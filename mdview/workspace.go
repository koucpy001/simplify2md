package main

import (
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// Only the native picker grants enumeration. Opening a single file never grants its parent.
type workspaceGrant struct {
	mu   sync.Mutex
	root *os.Root
}

type WorkspaceEntry struct {
	Name      string `json:"name"`
	ID        string `json:"id"`
	Directory bool   `json:"directory"`
}

func (w *workspaceGrant) close() {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.root != nil {
		w.root.Close()
		w.root = nil
	}
}

func (w *workspaceGrant) selectRoot(path string) error {
	root, err := os.OpenRoot(path)
	if err != nil {
		return err
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.root != nil {
		w.root.Close()
	}
	w.root = root
	return nil
}

// Rebind the existing watcher on cached switches without re-reading or granting a new path.
// Android additionally uses the list of open documents to retain SAF permissions.
func (a *App) SetWorkspaceDocuments(path, digest string, _ []string) error {
	if path == "" {
		a.stopWatching()
		return nil
	}
	if !a.canWrite(path) {
		return errors.New("文档尚未打开")
	}
	a.startWatching(path, digest, a.notifyFileChanged)
	return nil
}

func (a *App) PickWorkspace() (string, error) {
	path, err := runtime.OpenDirectoryDialog(a.ctx, runtime.OpenDialogOptions{Title: "选择 Markdown 工作区"})
	if err != nil || path == "" {
		return "", err
	}
	if err := a.workspace.selectRoot(path); err != nil {
		return "", err
	}
	return path, nil
}

// Directory IDs are relative to the selected root; file IDs are usable by ReadFileAt.
func (a *App) ListWorkspace(root, directory string) ([]WorkspaceEntry, error) {
	w := &a.workspace
	w.mu.Lock()
	defer w.mu.Unlock()
	dir, err := w.directory(root, directory)
	if err != nil {
		return nil, err
	}
	f, err := w.root.Open(dir)
	if err != nil {
		return nil, errWorkspace
	}
	defer f.Close()
	children, err := f.ReadDir(-1)
	if err != nil {
		return nil, errWorkspace
	}
	result := []WorkspaceEntry{}
	for _, child := range children {
		if child.Type()&os.ModeSymlink != 0 {
			continue
		}
		name := child.Name()
		id := filepath.Join(dir, name)
		if !child.IsDir() {
			ext := strings.ToLower(filepath.Ext(name))
			if !child.Type().IsRegular() || (ext != ".md" && ext != ".markdown") {
				continue
			}
			id = filepath.Join(root, id)
		}
		result = append(result, WorkspaceEntry{name, id, child.IsDir()})
	}
	return result, nil
}

var errWorkspace = errors.New("工作区不可用，请重新选择目录或单独打开文件")

// Caller holds w.mu.
func (w *workspaceGrant) directory(root, directory string) (string, error) {
	if w.root == nil || root != w.root.Name() {
		return "", errWorkspace
	}
	current, err := os.Stat(root)
	if err != nil {
		return "", errWorkspace
	}
	pinned, err := w.root.Stat(".")
	if err != nil || !os.SameFile(current, pinned) {
		return "", errWorkspace
	}
	dir := "."
	if directory != "" {
		if !filepath.IsLocal(directory) {
			return "", errWorkspace
		}
		for _, part := range strings.Split(filepath.ToSlash(directory), "/") {
			if part == "" || part == "." || part == ".." {
				return "", errWorkspace
			}
			dir = filepath.Join(dir, part)
			info, err := w.root.Lstat(dir)
			if err != nil || !info.IsDir() || info.Mode()&os.ModeSymlink != 0 {
				return "", errWorkspace
			}
		}
	}
	return dir, nil
}

// ReadWorkspaceText never updates recents, grants write access or switches watchers.
func (a *App) ReadWorkspaceText(root, path string) (string, error) {
	w := &a.workspace
	w.mu.Lock()
	defer w.mu.Unlock()
	rel, err := filepath.Rel(root, path)
	ext := strings.ToLower(filepath.Ext(rel))
	if err != nil || !filepath.IsLocal(rel) || (ext != ".md" && ext != ".markdown") {
		return "", errWorkspace
	}
	parent := filepath.Dir(rel)
	if parent == "." {
		parent = ""
	}
	if _, err = w.directory(root, parent); err != nil {
		return "", err
	}
	info, err := w.root.Lstat(rel)
	if err != nil || !info.Mode().IsRegular() {
		return "", errWorkspace
	}
	f, err := w.root.Open(rel)
	if err != nil {
		return "", err
	}
	defer f.Close()
	const limit = 16 << 20
	data, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return "", err
	}
	if len(data) > limit {
		return "", errors.New("文档超过 16 MiB")
	}
	return decodeBytes(data, detectEncoding(data)), nil
}
