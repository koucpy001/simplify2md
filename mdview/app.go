package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	goruntime "runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/fsnotify/fsnotify"
	"github.com/saintfish/chardet"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/runtime"
	"golang.org/x/text/encoding/simplifiedchinese"
	"golang.org/x/text/encoding/traditionalchinese"
)

// App struct
type App struct {
	workspace workspaceGrant
	ctx       context.Context
	// dirty/forceQuit are written from JS-binding goroutines and read on the
	// window-close path — atomics keep that cross-thread handoff race-free.
	dirty     atomic.Bool
	forceQuit atomic.Bool
	// watcher/watchDone are written from Wails binding goroutines
	// (startWatching/stopWatching) and must be guarded by watchMu to avoid a
	// concurrent read/write or a double close.
	watcher   *fsnotify.Watcher
	watchDone chan struct{}
	watchMu   sync.Mutex
	// allowedWrites is the set of paths the user has explicitly opened or
	// chosen via a save dialog. SaveFile only writes to these, so a malicious
	// or buggy frontend payload cannot redirect a save to an arbitrary path.
	allowedWrites map[string]struct{}
	writeMu       sync.Mutex
	// startupFile holds the path passed on the command line (e.g. by the .md
	// file association). The frontend reads it once after mount.
	startupFile string
	// updateClient / updateBaseURL let tests point CheckForUpdate at an
	// httptest.Server; nil/empty fall back to safe production defaults (GitHub
	// API, hard 5s timeout) so the app never hangs on a flaky network.
	updateClient  *http.Client
	updateBaseURL string
	// draftDir overrides the autosave directory (default under UserConfigDir).
	// Tests set it to t.TempDir() to stay off the real filesystem.
	draftDir string
	// configDir overrides the base config directory (default os.UserConfigDir),
	// so config-touching bindings can be tested off the real filesystem.
	configDir string
	// fullscreenActive tracks the immersive fullscreen request so repeated
	// SetImmersive(true, ...) calls (e.g. toggling keep-awake) do not re-enter
	// fullscreen or exit a window that was never fullscreened by us.
	fullscreenActive atomic.Bool
	// Test seams for native-only operations. nil means production behaviour.
	fullscreenFn    func(enabled bool) error
	saveImageDialog func(defaultName, pattern string) (string, error)
	revealFn        func(abs string) error
	// v0.4.0 P1-05/P1-06 export seams and single-flight guard.
	exportBusy   atomic.Bool
	exportDialog func(title, defaultName, pattern string) (string, error)
	pdfRenderer  func(html string) ([]byte, error)
}

const (
	updateDefaultURL    = "https://api.github.com/repos/koucpy001/simplify2md/releases/latest"
	updateSafeURLPrefix = "https://github.com/koucpy001/simplify2md/releases"
	updateTimeout       = 5 * time.Second
)

// draftKeyRe is the only gate on where a draft may be written: a 40-hex sha1
// (the frontend hashes the file path) or the literal "untitled". Any other key
// is rejected, so a malicious/buggy payload cannot escape the autosave dir via
// path traversal ("../../etc/passwd").
var draftKeyRe = regexp.MustCompile(`^[0-9a-f]{40}$|^untitled$`)

func NewApp() *App {
	return &App{
		updateClient:  &http.Client{Timeout: updateTimeout},
		updateBaseURL: updateDefaultURL,
	}
}

func (a *App) startup(ctx context.Context) { a.ctx = ctx }

// SetStartupArgs captures the process arguments so the frontend can open the
// file the OS launched with (double-click, "Open with").
func (a *App) SetStartupArgs(args []string) {
	if p, ok := firstExistingFile(args); ok {
		a.startupFile = p
	}
}

// GetStartupFile returns the file path passed on the command line, or "" when
// the app was launched without one.
func (a *App) GetStartupFile() string { return a.startupFile }

// onSecondInstanceLaunch routes a second launch's argument (another
// double-clicked file) into the running window instead of opening a second
// one; main.go enables the single-instance lock this hook belongs to.
func (a *App) onSecondInstanceLaunch(data options.SecondInstanceData) {
	if a.ctx == nil {
		return
	}
	if p, ok := firstExistingFile(data.Args); ok {
		runtime.EventsEmit(a.ctx, "mdview:open-path", p)
	}
}

// firstExistingFile returns the first argument that names an existing file,
// filtering out flags and vanished paths.
func firstExistingFile(args []string) (string, bool) {
	for _, arg := range args {
		if strings.HasPrefix(arg, "-") {
			continue
		}
		if st, err := os.Stat(arg); err == nil && !st.IsDir() {
			return arg, true
		}
	}
	return "", false
}

// SetDirty records the modified flag; beforeClose uses it to guard exit.
func (a *App) SetDirty(d bool) { a.dirty.Store(d) }

// beforeClose blocks window close while there are unsaved changes and asks
// the frontend to show its own confirm dialog; the frontend then calls
// ConfirmExit to quit. A native MessageDialog here is not portable: close
// must hinge on matching its button-label result, which varies by platform.
func (a *App) beforeClose(ctx context.Context) (prevent bool) {
	if a.forceQuit.Load() || !a.dirty.Load() {
		return false
	}
	runtime.EventsEmit(a.ctx, "mdview:confirm-exit")
	return true
}

// ConfirmExit quits unconditionally; the frontend calls it after the user
// agrees to discard unsaved changes.
func (a *App) ConfirmExit() {
	a.forceQuit.Store(true)
	runtime.Quit(a.ctx)
}

// SetTitle updates the native window title.
func (a *App) SetTitle(title string) { runtime.WindowSetTitle(a.ctx, title) }

// SetImmersive toggles immersive reading fullscreen (v0.4.0 P1-01). keepAwake
// is Android-only (screen-on); Windows keeps the window fullscreen state and
// restores the previous non-fullscreen placement on disable.
func (a *App) SetImmersive(enabled bool, keepAwake bool) error {
	_ = keepAwake
	if enabled {
		if a.fullscreenActive.Swap(true) {
			return nil
		}
	} else {
		if !a.fullscreenActive.Swap(false) {
			return nil
		}
	}
	if a.fullscreenFn != nil {
		err := a.fullscreenFn(enabled)
		if err != nil {
			a.fullscreenActive.Store(!enabled)
		}
		return err
	}
	if a.ctx == nil {
		a.fullscreenActive.Store(!enabled)
		return errors.New("no window context")
	}
	if enabled {
		runtime.WindowFullscreen(a.ctx)
	} else {
		runtime.WindowUnfullscreen(a.ctx)
	}
	return nil
}

// OpenResult is returned by OpenFile / ReadFileAt.
type OpenResult struct {
	Path     string `json:"path"`
	Content  string `json:"content"`
	Encoding string `json:"encoding"`
	Newline  string `json:"newline"`
	// Sha256 is the raw on-disk bytes hash used as the save-conflict baseline.
	Sha256 string `json:"sha256"`
}

func sha256Hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// OpenFile shows a native file dialog and reads the chosen Markdown file.
func (a *App) OpenFile() (OpenResult, error) {
	path, err := runtime.OpenFileDialog(a.ctx, runtime.OpenDialogOptions{
		Title: "打开 Markdown",
		Filters: []runtime.FileFilter{
			{DisplayName: "Markdown", Pattern: "*.md;*.markdown;*.txt"},
			{DisplayName: "所有文件", Pattern: "*.*"},
		},
	})
	if err != nil {
		return OpenResult{}, err
	}
	if path == "" {
		return OpenResult{}, errors.New("cancelled")
	}
	return a.ReadFileAt(path)
}

// ReadFileAt reads a given path with encoding + newline detection, starts
// watching it for external changes, and records it as the most recent file.
func (a *App) ReadFileAt(path string) (OpenResult, error) {
	if path == "" {
		return OpenResult{}, errors.New("empty path")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		return OpenResult{}, err
	}
	enc := detectEncoding(b)
	nl := detectNewline(b)
	a.recordRecent(path)
	a.allowWrite(path)
	digest := sha256Hex(b)
	a.startWatching(path, digest, a.notifyFileChanged)
	return OpenResult{
		Path:     path,
		Content:  decodeBytes(b, enc),
		Encoding: enc,
		Newline:  nl,
		Sha256:   digest,
	}, nil
}

// allowWrite records path as a permitted save target (after an explicit
// open or save-dialog choice). filepath.Clean normalizes case/separator
// differences between the opened and the later saved path.
func (a *App) allowWrite(path string) {
	a.writeMu.Lock()
	if a.allowedWrites == nil {
		a.allowedWrites = make(map[string]struct{})
	}
	a.allowedWrites[filepath.Clean(path)] = struct{}{}
	a.writeMu.Unlock()
}

// canWrite reports whether path is a permitted save target.
func (a *App) canWrite(path string) bool {
	a.writeMu.Lock()
	defer a.writeMu.Unlock()
	_, ok := a.allowedWrites[filepath.Clean(path)]
	return ok
}

// SaveFile writes content back to path in the file's original encoding and
// newline style, so GBK/Big5/CRLF files round-trip without corruption. The
// write is atomic (temp file + rename) and records the path as most recent.
func (a *App) SaveFile(path, content, encoding, newline, expected string) (string, error) {
	if path == "" {
		return "", errors.New("no path")
	}
	if !a.canWrite(path) {
		return "", errors.New("path not permitted")
	}
	b, err := encodeContent(applyNewline(content, newline), encoding)
	if err != nil {
		return "", err
	}
	// Compare the destination again after the dialog and history backup.
	state, err := a.GetFileState(path)
	if err != nil {
		return "", err
	}
	if state.Sha256 != expected {
		return "", errors.New("save-target-changed")
	}
	if err := writeFileAtomic(path, b); err != nil {
		return "", err
	}
	a.recordRecent(path)
	a.allowWrite(path)
	digest := sha256Hex(b)
	a.startWatching(path, digest, a.notifyFileChanged)
	return digest, nil
}

// PickSavePath shows a native save dialog and returns the chosen path ("" when
// cancelled); the frontend then passes it to SaveFile. This backs 另存为 and
// the first save of an untitled document.
func (a *App) PickSavePath(defaultName string) (string, error) {
	p, err := runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           "保存 Markdown",
		DefaultFilename: defaultName,
		Filters: []runtime.FileFilter{
			{DisplayName: "Markdown", Pattern: "*.md;*.markdown;*.txt"},
		},
	})
	if err != nil {
		return "", err
	}
	if p != "" {
		a.allowWrite(p)
	}
	return p, nil
}

// ---- file safety: save-conflict state + pre-overwrite history (P0-02/P0-03) ----

// FileState is the content hash + size used to detect external changes without
// trusting mtime (same-length rewrites and timestamp-unavailable files).
type FileState struct {
	Exists bool   `json:"exists"`
	Sha256 string `json:"sha256"`
	Size   int64  `json:"size"`
}

// GetFileState hashes the current bytes at path. A missing file is an ordinary
// {exists:false} result; permission and I/O failures are errors so the
// frontend can show the "read failed" conflict path.
func (a *App) GetFileState(path string) (FileState, error) {
	if path == "" {
		return FileState{}, errors.New("empty path")
	}
	f, err := os.Open(path)
	if err != nil {
		if os.IsNotExist(err) {
			return FileState{}, nil
		}
		return FileState{}, err
	}
	defer f.Close()
	h := sha256.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return FileState{}, err
	}
	return FileState{Exists: true, Sha256: hex.EncodeToString(h.Sum(nil)), Size: n}, nil
}

// BackupInfo describes one pre-overwrite snapshot.
type BackupInfo struct {
	ID        string `json:"id"`
	CreatedAt int64  `json:"createdAt"`
	Size      int64  `json:"size"`
}

// BackupContent is the decoded snapshot returned to the editor.
type BackupContent struct {
	ID        string `json:"id"`
	CreatedAt int64  `json:"createdAt"`
	Content   string `json:"content"`
	Encoding  string `json:"encoding"`
	Newline   string `json:"newline"`
}

const backupRetention = 5

// backupIDRe is the only gate on a backup file name: numeric milliseconds
// only, so an id can never escape the per-document backup directory.
var backupIDRe = regexp.MustCompile(`^[0-9]{1,18}$`)

// backupRoot returns <configDir>/simplify2md/backups; configDir is injected by
// tests so they never touch the real user profile.
func (a *App) backupRoot() string {
	base := a.configDir
	if base == "" {
		var err error
		base, err = os.UserConfigDir()
		if err != nil {
			return ""
		}
	}
	return filepath.Join(base, "simplify2md", "backups")
}

func (a *App) backupDirFor(path string) string {
	root := a.backupRoot()
	if root == "" {
		return ""
	}
	return filepath.Join(root, sha256Hex([]byte(path)))
}

func parseBackupFileName(name string) (string, int64, bool) {
	if !strings.HasSuffix(name, ".bak") {
		return "", 0, false
	}
	id := strings.TrimSuffix(name, ".bak")
	if !backupIDRe.MatchString(id) {
		return "", 0, false
	}
	n, err := strconv.ParseInt(id, 10, 64)
	if err != nil {
		return "", 0, false
	}
	return id, n, true
}

func (a *App) backupEntries(path string) ([]BackupInfo, error) {
	dir := a.backupDirFor(path)
	if dir == "" {
		return nil, errors.New("cannot resolve backup directory")
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return []BackupInfo{}, nil
		}
		return nil, err
	}
	out := make([]BackupInfo, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		id, createdAt, ok := parseBackupFileName(e.Name())
		if !ok {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, BackupInfo{ID: id, CreatedAt: createdAt, Size: info.Size()})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CreatedAt != out[j].CreatedAt {
			return out[i].CreatedAt > out[j].CreatedAt
		}
		return out[i].ID > out[j].ID
	})
	return out, nil
}

// CreateBackup snapshots the current on-disk bytes of path. A missing file is a
// no-op (nothing to preserve); other read failures abort so the caller can
// refuse to overwrite without a backup. Retention keeps the newest 5 per path.
func (a *App) CreateBackup(path string) error {
	if path == "" {
		return errors.New("empty path")
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	dir := a.backupDirFor(path)
	if dir == "" {
		return errors.New("cannot resolve backup directory")
	}
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	existing, err := a.backupEntries(path)
	if err != nil {
		return err
	}
	idNum := time.Now().UnixMilli()
	for _, e := range existing {
		if e.CreatedAt >= idNum {
			idNum = e.CreatedAt + 1
		}
	}
	id := strconv.FormatInt(idNum, 10)
	if err := writeFileAtomic(filepath.Join(dir, id+".bak"), raw); err != nil {
		return err
	}
	if list, err := a.backupEntries(path); err == nil {
		for i := backupRetention; i < len(list); i++ {
			_ = os.Remove(filepath.Join(dir, list[i].ID+".bak"))
		}
	}
	return nil
}

// ListBackups returns snapshots for path, newest first.
func (a *App) ListBackups(path string) ([]BackupInfo, error) {
	if path == "" {
		return nil, errors.New("empty path")
	}
	return a.backupEntries(path)
}

// LoadBackup decodes one snapshot with the same encoding/newline detection as
// ReadFileAt so restoring preserves the original file's byte conventions.
func (a *App) LoadBackup(path, id string) (BackupContent, error) {
	if path == "" {
		return BackupContent{}, errors.New("empty path")
	}
	if !backupIDRe.MatchString(id) {
		return BackupContent{}, fmt.Errorf("invalid backup id %q", id)
	}
	dir := a.backupDirFor(path)
	if dir == "" {
		return BackupContent{}, errors.New("cannot resolve backup directory")
	}
	raw, err := os.ReadFile(filepath.Join(dir, id+".bak"))
	if err != nil {
		return BackupContent{}, err
	}
	createdAt, _ := strconv.ParseInt(id, 10, 64)
	enc := detectEncoding(raw)
	return BackupContent{
		ID:        id,
		CreatedAt: createdAt,
		Content:   decodeBytes(raw, enc),
		Encoding:  enc,
		Newline:   detectNewline(raw),
	}, nil
}

// writeFileAtomic writes b to path via a temp file in the same directory plus
// a rename, so a crash mid-write can never leave a truncated file behind.
func writeFileAtomic(path string, b []byte) error {
	tmp, err := os.CreateTemp(filepath.Dir(path), filepath.Base(path)+".*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(b); err != nil {
		tmp.Close()
		os.Remove(tmpName)
		return err
	}
	// Flush to stable storage before rename so a power loss after rename
	// cannot leave a truncated/empty file.
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		os.Remove(tmpName)
		return err
	}
	if err := tmp.Close(); err != nil {
		os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		os.Remove(tmpName)
		return err
	}
	return nil
}

// ---- external file change detection ----

func (a *App) notifyFileChanged() {
	if a.ctx != nil {
		runtime.EventsEmit(a.ctx, "mdview:file-changed")
	}
}

// startWatching watches the file's directory and notifies the frontend when
// the file itself is modified by something other than this app. Watching the
// directory (not the file) survives editors that replace files on save.
func (a *App) startWatching(path, digest string, notify func()) {
	a.watchMu.Lock()
	a.stopWatchingLocked()
	w, err := fsnotify.NewWatcher()
	if err != nil {
		a.watchMu.Unlock()
		return
	}
	if err := w.Add(filepath.Dir(path)); err != nil {
		w.Close()
		a.watchMu.Unlock()
		return
	}
	cleanPath := filepath.Clean(path)
	done := make(chan struct{})
	a.watcher = w
	a.watchDone = done
	a.watchMu.Unlock()
	go func() {
		defer w.Close()
		// Also check the gap between reading the bytes and registering the watcher.
		const settle = 60 * time.Millisecond
		timer := time.NewTimer(settle)
		defer timer.Stop()
		for {
			select {
			case <-done:
				return
			case ev, ok := <-w.Events:
				if !ok {
					return
				}
				if !strings.EqualFold(filepath.Clean(ev.Name), cleanPath) {
					continue
				}
				if ev.Op&(fsnotify.Write|fsnotify.Create|fsnotify.Remove|fsnotify.Rename) != 0 {
					timer.Reset(settle)
				}
			case <-timer.C:
				state, err := a.GetFileState(cleanPath)
				if err == nil && state.Sha256 == digest {
					continue
				}
				select {
				case <-done:
					return
				default:
					digest = state.Sha256
					notify()
				}
			case _, ok := <-w.Errors:
				if !ok {
					return
				}
			}
		}
	}()
}

func (a *App) stopWatching() {
	a.watchMu.Lock()
	a.stopWatchingLocked()
	a.watchMu.Unlock()
}

// stopWatchingLocked tears down the current watcher. Caller must hold watchMu.
func (a *App) stopWatchingLocked() {
	if a.watchDone != nil {
		close(a.watchDone)
		a.watchDone = nil
	}
	if a.watcher != nil {
		a.watcher.Close()
		a.watcher = nil
	}
}

// ---- image loading ----

// ImageData carries base64 bytes + mime + byte size for a local image.
type ImageData struct {
	B64  string `json:"b64"`
	Mime string `json:"mime"`
	Size int64  `json:"size"`
}

// maxImageBytes caps what LoadImageForSrc will bridge to the WebView; base64
// costs ×1.33 memory, and nothing in a Markdown doc needs a bigger payload.
const maxImageBytes = 32 << 20

// imageError prefixes stable tokens (v0.3.1) so the frontend can distinguish
// missing files, permission failures and unsupported formats in its in-place
// retry placeholder.
func imageLoadError(err error, abs string) error {
	if os.IsNotExist(err) {
		return fmt.Errorf("image-missing: %s", abs)
	}
	if os.IsPermission(err) {
		return fmt.Errorf("image-permission: %s", abs)
	}
	return fmt.Errorf("image-load-failed: %w", err)
}

// LoadImageForSrc resolves a (possibly relative) image src against the open
// Markdown file's directory and optional imageRoot, reads the bytes, and
// returns base64 + mime so the WebView can use a data URL. This mirrors
// soloMD's image-resolve.ts logic in Go, replacing Tauri's convertFileSrc.
func (a *App) LoadImageForSrc(src, mdPath, imageRoot string) (ImageData, error) {
	if src == "" {
		return ImageData{}, errors.New("empty src")
	}
	abs := resolveImagePath(src, mdPath, imageRoot)
	// Reject unsupported image extensions up front (before touching disk):
	// mimeByExt returns application/octet-stream for anything it doesn't
	// recognize, which would otherwise be bridged to the WebView as a data URL.
	ext := filepath.Ext(abs)
	if mimeByExt(ext) == "application/octet-stream" {
		return ImageData{}, fmt.Errorf("image-unsupported-format: %s", ext)
	}
	st, err := os.Stat(abs)
	if err != nil {
		return ImageData{}, imageLoadError(err, abs)
	}
	if st.Size() > maxImageBytes {
		return ImageData{}, fmt.Errorf("image-too-large: image larger than %d MB: %s", maxImageBytes>>20, abs)
	}
	b, err := os.ReadFile(abs)
	if err != nil {
		return ImageData{}, imageLoadError(err, abs)
	}
	return ImageData{B64: base64.StdEncoding.EncodeToString(b), Mime: mimeByExt(ext), Size: st.Size()}, nil
}

// resolveImageOperationPath validates an image reference for file operations
// (save-as / reveal). Relative references require mdPath to be a document this
// session opened or saved, mirroring the canWrite allowlist; absolute image
// sources are allowed only when they are a supported, existing image file.
func (a *App) resolveImageOperationPath(src, mdPath, imageRoot string) (string, error) {
	if src == "" {
		return "", errors.New("empty src")
	}
	probe := strings.ReplaceAll(src, "\\", "/")
	isAbsolute := strings.HasPrefix(probe, "/") || hasDriveLetter(probe)
	if !isAbsolute {
		if mdPath == "" || !a.canWrite(mdPath) {
			return "", errors.New("path not permitted")
		}
	}
	abs := resolveImagePath(src, mdPath, imageRoot)
	ext := filepath.Ext(abs)
	if mimeByExt(ext) == "application/octet-stream" {
		return "", fmt.Errorf("image-unsupported-format: %s", ext)
	}
	st, err := os.Stat(abs)
	if err != nil {
		return "", imageLoadError(err, abs)
	}
	if !st.Mode().IsRegular() {
		return "", fmt.Errorf("image-load-failed: not a regular file: %s", abs)
	}
	if st.Size() > maxImageBytes {
		return "", fmt.Errorf("image-too-large: image larger than %d MB: %s", maxImageBytes>>20, abs)
	}
	return abs, nil
}

// sanitizeImageSaveName keeps only the basename and strips characters Windows
// forbids in file names, falling back to the source file's name.
func sanitizeImageSaveName(name, abs string) string {
	base := strings.ReplaceAll(name, "\\", "/")
	if i := strings.LastIndex(base, "/"); i >= 0 {
		base = base[i+1:]
	}
	base = strings.Map(func(r rune) rune {
		if r < 0x20 || strings.ContainsRune(`<>:"/\|?*`, r) {
			return '_'
		}
		return r
	}, base)
	base = strings.TrimSpace(base)
	if base == "" || base == "." || base == ".." {
		base = filepath.Base(abs)
	}
	return base
}

// SaveImageAs copies the original image bytes to a user-chosen destination.
// Cancel returns "" with no error, matching PickSavePath.
func (a *App) SaveImageAs(src, mdPath, imageRoot, defaultName string) (string, error) {
	abs, err := a.resolveImageOperationPath(src, mdPath, imageRoot)
	if err != nil {
		return "", err
	}
	name := sanitizeImageSaveName(defaultName, abs)
	ext := filepath.Ext(abs)
	pattern := "*" + ext
	dialog := a.saveImageDialog
	if dialog == nil {
		if a.ctx == nil {
			return "", errors.New("no window context")
		}
		dialog = func(defaultName, pattern string) (string, error) {
			return runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
				Title:           "图片另存为",
				DefaultFilename: defaultName,
				Filters: []runtime.FileFilter{
					{DisplayName: "图片", Pattern: pattern},
					{DisplayName: "所有文件", Pattern: "*.*"},
				},
			})
		}
	}
	dest, err := dialog(name, pattern)
	if err != nil {
		return "", err
	}
	if dest == "" {
		return "", nil
	}
	raw, err := os.ReadFile(abs)
	if err != nil {
		return "", imageLoadError(err, abs)
	}
	if int64(len(raw)) > maxImageBytes {
		return "", fmt.Errorf("image-too-large: image larger than %d MB: %s", maxImageBytes>>20, abs)
	}
	if err := writeFileAtomic(dest, raw); err != nil {
		return "", fmt.Errorf("image-save-failed: %w", err)
	}
	return dest, nil
}

// RevealImage opens the OS file manager with the resolved image selected.
// Windows only; other platforms report a stable unsupported token.
func (a *App) RevealImage(src, mdPath, imageRoot string) error {
	abs, err := a.resolveImageOperationPath(src, mdPath, imageRoot)
	if err != nil {
		return err
	}
	if a.revealFn != nil {
		return a.revealFn(abs)
	}
	if goruntime.GOOS != "windows" {
		return errors.New("image-reveal-unsupported")
	}
	explorer := "explorer.exe"
	if root := os.Getenv("SystemRoot"); root != "" {
		candidate := filepath.Join(root, "explorer.exe")
		if _, statErr := os.Stat(candidate); statErr == nil {
			explorer = candidate
		}
	}
	cmd := exec.Command(explorer, "/select,"+abs)
	if err := cmd.Start(); err != nil {
		return fmt.Errorf("image-reveal-failed: %w", err)
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

// resolveImagePath turns a markdown image src into an absolute filesystem
// path: absolute srcs pass through; relative srcs resolve against imageRoot
// (if absolute) or the md file's directory, like Typora/soloMD.
func decodeImagePath(src string) string {
	src = strings.ReplaceAll(src, "\\", "/")
	// Markdown emits URL-escaped names. Decode each name once, preserving
	// literal '+' and keeping escaped separators out of the path structure.
	if strings.Contains(src, "%") {
		parts := strings.Split(src, "/")
		for i, part := range parts {
			name, err := url.PathUnescape(part)
			if err != nil || name == ".." || name == "." || strings.ContainsAny(name, "/\\:\x00") {
				continue
			}
			parts[i] = name
		}
		src = strings.Join(parts, "/")
	}
	return src
}

func resolveImagePath(src, mdPath, imageRoot string) string {
	src, _, _ = strings.Cut(src, "?")
	src, _, _ = strings.Cut(src, "#")
	src = decodeImagePath(src)
	imageRoot = decodeImagePath(imageRoot)
	abs := strings.HasPrefix(src, "/") || hasDriveLetter(src)
	if !abs {
		base := ""
		if imageRoot != "" {
			if strings.HasPrefix(imageRoot, "/") || hasDriveLetter(imageRoot) {
				base = imageRoot
			} else if mdPath != "" {
				base = filepath.Join(filepath.Dir(mdPath), imageRoot)
			}
		}
		if base == "" && mdPath != "" {
			base = filepath.Dir(mdPath)
		}
		src = filepath.Join(base, src)
	}
	return filepath.Clean(strings.ReplaceAll(src, "/", string(filepath.Separator)))
}

func hasDriveLetter(p string) bool {
	return len(p) >= 2 && p[1] == ':'
}

func mimeByExt(ext string) string {
	switch strings.ToLower(ext) {
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".gif":
		return "image/gif"
	case ".webp":
		return "image/webp"
	case ".svg":
		return "image/svg+xml"
	case ".bmp":
		return "image/bmp"
	case ".tif", ".tiff":
		return "image/tiff"
	default:
		return "application/octet-stream"
	}
}

// ---- encoding detection / conversion ----

// Keep valid UTF-8 and NUL-containing binary data out of charset guessing.
// For other inputs let chardet pick between
// GB18030 (covers GBK/GB2312) and Big5. When chardet can't identify a CJK
// charset, fall back to a GB18030 sanity probe: GB18030 decodes nearly every
// byte sequence cleanly, so the probe is only trusted for text-like input —
// no NUL bytes, and the decoded string must actually contain CJK. Random
// binary and Western text fall back to UTF-8 instead of being mis-detected
// (and later re-encoded) as GB18030.
func detectEncoding(b []byte) string {
	if utf8.Valid(b) || bytes.IndexByte(b, 0) >= 0 {
		return "utf-8"
	}
	// DetectBest returns whichever parallel recognizer finished first on a tie.
	results, _ := chardet.NewTextDetector().DetectAll(b)
	if len(results) > 1 && results[0].Confidence == results[1].Confidence {
		// Mirror Android's CommonHanStatisticDetector for ambiguous short text.
		score := func(s string) int {
			const common = "的一是了我不人在他有这個上来到时地說去子就出也会着看那你好和又里過对得以然家她後天小而心下門么之都可乐年頭生孩子見很大地方行事開长樣間想問工白发文方親些主當從动才表國為與於還沒個麼這說會時來裡過著"
			count := 0
			for _, r := range s {
				if r == utf8.RuneError {
					return -1
				}
				if r > 127 && strings.ContainsRune(common, r) {
					count++
				}
			}
			return count
		}
		big := score(decodeBytes(b, "big5"))
		if big > 0 && big > score(decodeBytes(b, "gb18030")) {
			return "big5"
		}
	} else if len(results) > 0 {
		switch results[0].Charset {
		case "GB-2312", "GB18030", "GBK":
			return "gb18030"
		case "Big5":
			return "big5"
		}
	}
	if dec, err := simplifiedchinese.GB18030.NewDecoder().Bytes(b); err == nil &&
		!strings.ContainsRune(string(dec), '\uFFFD') && containsCJK(string(dec)) {
		return "gb18030"
	}
	// Symmetric Big5 fallback: when chardet misses a Big5 file it would
	// otherwise be decoded as UTF-8 and permanently corrupted on save.
	if dec, err := traditionalchinese.Big5.NewDecoder().Bytes(b); err == nil &&
		!strings.ContainsRune(string(dec), '\uFFFD') && containsCJK(string(dec)) {
		return "big5"
	}
	return "utf-8"
}

// containsCJK reports whether s has at least one Han character.
func containsCJK(s string) bool {
	for _, r := range s {
		if (r >= 0x3400 && r <= 0x9FFF) || (r >= 0xF900 && r <= 0xFAFF) {
			return true
		}
	}
	return false
}

func decodeBytes(b []byte, enc string) string {
	switch enc {
	case "gb18030":
		if dec, err := simplifiedchinese.GB18030.NewDecoder().Bytes(b); err == nil {
			return string(dec)
		}
	case "big5":
		if dec, err := traditionalchinese.Big5.NewDecoder().Bytes(b); err == nil {
			return string(dec)
		}
	}
	return string(b)
}

func encodeContent(s, enc string) ([]byte, error) {
	switch enc {
	case "gb18030":
		return simplifiedchinese.GB18030.NewEncoder().Bytes([]byte(s))
	case "big5":
		return traditionalchinese.Big5.NewEncoder().Bytes([]byte(s))
	default:
		return []byte(s), nil
	}
}

// ---- newline detection / conversion ----

// detectNewline picks the dominant line-ending style instead of "any CRLF
// wins", so an LF file with one stray CRLF keeps LF (only that one line is
// normalized on save) rather than having the whole file rewritten to CRLF.
func detectNewline(b []byte) string {
	crlf := bytes.Count(b, []byte("\r\n"))
	lf := bytes.Count(b, []byte("\n")) - crlf
	if crlf > lf {
		return "crlf"
	}
	return "lf"
}

// applyNewline converts content to the file's original newline style. The
// editor (CodeMirror) keeps everything as LF internally, so a CRLF file is
// re-expanded on save; an LF file passes through untouched.
func applyNewline(content, newline string) string {
	if newline == "crlf" {
		s := strings.ReplaceAll(content, "\r\n", "\n")
		return strings.ReplaceAll(s, "\n", "\r\n")
	}
	return content
}

// ---- recent files / session restore ----

type appConfig struct {
	RecentFiles []string `json:"recentFiles"`
	LastFile    string   `json:"lastFile"`
}

func (a *App) configPath() string {
	dir := a.configDir
	if dir == "" {
		var err error
		dir, err = os.UserConfigDir()
		if err != nil {
			return ""
		}
	}
	return filepath.Join(dir, "simplify2md", "config.json")
}

func (a *App) loadConfig() appConfig {
	var c appConfig
	if p := a.configPath(); p != "" {
		if b, err := os.ReadFile(p); err == nil {
			json.Unmarshal(b, &c)
		}
	}
	return c
}

func (a *App) saveConfig(c appConfig) {
	p := a.configPath()
	if p == "" {
		return
	}
	if err := os.MkdirAll(filepath.Dir(p), 0755); err != nil {
		return
	}
	if b, err := json.MarshalIndent(c, "", "  "); err == nil {
		os.WriteFile(p, b, 0644)
	}
}

func (a *App) recordRecent(path string) {
	c := a.loadConfig()
	out := []string{path}
	for _, p := range c.RecentFiles {
		if p != path {
			out = append(out, p)
		}
		if len(out) >= 10 {
			break
		}
	}
	c.RecentFiles = out
	c.LastFile = path
	a.saveConfig(c)
}

// GetRecents returns the recent-file list, most recent first.
func (a *App) GetRecents() []string { return a.loadConfig().RecentFiles }

// RemoveRecent drops a path from the recent list, e.g. when the file has
// disappeared from disk and startup restore can no longer open it.
func (a *App) RemoveRecent(path string) {
	c := a.loadConfig()
	out := make([]string, 0, len(c.RecentFiles))
	for _, p := range c.RecentFiles {
		if p != path {
			out = append(out, p)
		}
	}
	c.RecentFiles = out
	a.saveConfig(c)
}

// ---- update check ----

// UpdateInfo describes a possible newer release. HasUpdate is false when the
// app is up to date, on "dev" builds, or when the version can't be compared.
// HtmlURL is only ever the whitelisted GitHub releases URL; it is never opened
// by Go — the frontend calls runtime.BrowserOpenURL on it.
type UpdateInfo struct {
	HasUpdate bool   `json:"hasUpdate"`
	LatestTag string `json:"latestTag"`
	HtmlURL   string `json:"htmlURL"`
}

// CheckForUpdate queries the GitHub releases API for a newer tag than the
// running build. It is intentionally fail-soft: network errors, non-200
// responses, malformed JSON, and unparseable versions all return without
// panicking and without crashing the app. A "dev" build (or version it can't
// parse) yields HasUpdate=false and a nil error, i.e. "no update, nothing to
// do". The http client / base URL are field-injectable so tests can target an
// httptest.Server.
func (a *App) CheckForUpdate() (UpdateInfo, error) {
	info := UpdateInfo{HasUpdate: false}
	if appVersion == "dev" {
		return info, nil
	}
	client := a.updateClient
	if client == nil {
		client = &http.Client{Timeout: updateTimeout}
	}
	url := a.updateBaseURL
	if url == "" {
		url = updateDefaultURL
	}
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return info, err
	}
	req.Header.Set("User-Agent", "simplify2md")
	req.Header.Set("Accept", "application/vnd.github+json")
	resp, err := client.Do(req)
	if err != nil {
		return info, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return info, fmt.Errorf("update check returned status %d", resp.StatusCode)
	}
	var payload struct {
		TagName string `json:"tag_name"`
		HtmlURL string `json:"html_url"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return info, err
	}
	// A version we can't compare is treated as "no update" rather than an
	// error, so a malformed upstream tag never nags the user.
	hasUpdate, err := versionGreaterThan(payload.TagName, appVersion)
	if err != nil {
		return info, nil
	}
	info.HasUpdate = hasUpdate
	info.LatestTag = payload.TagName
	// Strictly whitelist the release URL: anything not under our releases
	// namespace is dropped, preventing an open-redirect / XSS→RCE hand-off.
	if strings.HasPrefix(payload.HtmlURL, updateSafeURLPrefix) {
		info.HtmlURL = payload.HtmlURL
	} else {
		info.HtmlURL = ""
	}
	return info, nil
}

// versionGreaterThan reports whether latest is semantically greater than
// current. Both sides have a leading "v" stripped before comparison;
// missing minor/patch fields are treated as 0. A non-numeric CORE segment on
// either side is a parse error (caller maps that to "no update").
// Prerelease/build metadata ("-rc1", "+build") is stripped first, on both
// platforms (android Semver.parse): a prerelease build must still compare
// against the stable release it precedes, or its update check dies silently.
func versionGreaterThan(latest, current string) (bool, error) {
	la, err1 := parseSemver(latest)
	ca, err2 := parseSemver(current)
	if err1 != nil || err2 != nil {
		return false, fmt.Errorf("unparseable version: latest=%q current=%q", latest, current)
	}
	for i := 0; i < 3; i++ {
		if la[i] != ca[i] {
			return la[i] > ca[i], nil
		}
	}
	return false, nil
}

func parseSemver(v string) ([3]int, error) {
	var nums [3]int
	core := strings.TrimPrefix(v, "v")
	if i := strings.IndexAny(core, "-+"); i >= 0 {
		core = core[:i]
	}
	parts := strings.Split(core, ".")
	for i := 0; i < 3; i++ {
		if i >= len(parts) {
			continue
		}
		n, err := strconv.Atoi(strings.TrimSpace(parts[i]))
		if err != nil {
			return nums, fmt.Errorf("invalid version segment %q", parts[i])
		}
		nums[i] = n
	}
	return nums, nil
}

// ---- autosave drafts ----

// DraftInfo is the metadata the frontend lists to populate the draft picker.
type DraftInfo struct {
	Key     string `json:"key"`
	ModTime int64  `json:"modTime"`
}

// autosaveDir returns the draft store, defaulting to
// <UserConfigDir>/simplify2md/autosave unless draftDir was injected (tests).
func (a *App) autosaveDir() string {
	if a.draftDir != "" {
		return a.draftDir
	}
	base, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(base, "simplify2md", "autosave")
}

// SaveDraft writes content to <dir>/<key>.md. key must be a 40-hex sha1 or the
// literal "untitled"; anything else is rejected to block path traversal. Disk
// errors are returned for the frontend to handle silently.
func (a *App) SaveDraft(key, content string) error {
	if !draftKeyRe.MatchString(key) {
		return fmt.Errorf("invalid draft key %q", key)
	}
	dir := a.autosaveDir()
	if dir == "" {
		return errors.New("cannot resolve autosave directory")
	}
	if err := os.MkdirAll(dir, 0755); err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(dir, key+".md"), []byte(content))
}

// ListDrafts returns all drafts sorted by modification time, newest first.
// A missing directory yields an empty list rather than an error.
func (a *App) ListDrafts() ([]DraftInfo, error) {
	dir := a.autosaveDir()
	if dir == "" {
		return nil, errors.New("cannot resolve autosave directory")
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return []DraftInfo{}, nil
		}
		return nil, err
	}
	out := make([]DraftInfo, 0, len(entries))
	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		name := e.Name()
		if !strings.HasSuffix(name, ".md") {
			continue
		}
		key := strings.TrimSuffix(name, ".md")
		if !draftKeyRe.MatchString(key) {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, DraftInfo{Key: key, ModTime: info.ModTime().Unix()})
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].ModTime > out[j].ModTime
	})
	return out, nil
}

// LoadDraft returns the content of a previously saved draft. Same key
// whitelist as SaveDraft.
func (a *App) LoadDraft(key string) (string, error) {
	if !draftKeyRe.MatchString(key) {
		return "", fmt.Errorf("invalid draft key %q", key)
	}
	dir := a.autosaveDir()
	if dir == "" {
		return "", errors.New("cannot resolve autosave directory")
	}
	b, err := os.ReadFile(filepath.Join(dir, key+".md"))
	if err != nil {
		return "", err
	}
	return string(b), nil
}

// ClearDraft deletes a single draft. Same key whitelist; deleting a
// non-existent key is a no-op (idempotent) rather than an error.
func (a *App) ClearDraft(key string) error {
	if !draftKeyRe.MatchString(key) {
		return fmt.Errorf("invalid draft key %q", key)
	}
	dir := a.autosaveDir()
	if dir == "" {
		return errors.New("cannot resolve autosave directory")
	}
	err := os.Remove(filepath.Join(dir, key+".md"))
	if err != nil && !os.IsNotExist(err) {
		return err
	}
	return nil
}

// ClearRecents wipes the recent-files list and the last-opened file. We also
// clear LastFile for hygiene; the frontend's true recovery source is
// recents[0], so this does not lose anything the UI relies on.
func (a *App) ClearRecents() {
	c := a.loadConfig()
	c.RecentFiles = nil
	c.LastFile = ""
	a.saveConfig(c)
}
