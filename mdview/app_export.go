package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"github.com/wailsapp/wails/v2/pkg/runtime"
)

// sanitizeExportName keeps only the basename and strips characters forbidden
// on Windows/SAF, then guarantees the expected extension.
func sanitizeExportName(defaultName, ext string) string {
	base := strings.ReplaceAll(defaultName, "\\", "/")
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
		base = "document"
	}
	suffix := "." + strings.TrimPrefix(ext, ".")
	if strings.HasSuffix(strings.ToLower(base), strings.ToLower(suffix)) {
		return base
	}
	if dot := strings.LastIndex(base, "."); dot > 0 && dot < len(base)-1 {
		tail := base[dot+1:]
		alnum := len(tail) <= 5
		for _, r := range tail {
			if !((r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9')) {
				alnum = false
				break
			}
		}
		if alnum {
			base = base[:dot]
		}
	}
	return base + suffix
}

func (a *App) pickExportDestination(title, defaultName, pattern string) (string, error) {
	if a.exportDialog != nil {
		return a.exportDialog(title, defaultName, pattern)
	}
	if a.ctx == nil {
		return "", errors.New("no window context")
	}
	label := "HTML 文件"
	if strings.HasSuffix(pattern, "pdf") {
		label = "PDF 文件"
	} else if strings.HasSuffix(pattern, "zip") {
		label = "ZIP 文件"
	}
	return runtime.SaveFileDialog(a.ctx, runtime.SaveDialogOptions{
		Title:           title,
		DefaultFilename: defaultName,
		Filters: []runtime.FileFilter{
			{DisplayName: label, Pattern: pattern},
		},
	})
}

func sameExportPath(dest, source string) bool {
	if source == "" || dest == "" {
		return false
	}
	da, errD := filepath.Abs(dest)
	sa, errS := filepath.Abs(source)
	if errD == nil && errS == nil && strings.EqualFold(filepath.Clean(da), filepath.Clean(sa)) {
		return true
	}
	if strings.EqualFold(filepath.Clean(dest), filepath.Clean(source)) {
		return true
	}
	di, errD := os.Stat(dest)
	si, errS := os.Stat(source)
	return errD == nil && errS == nil && os.SameFile(di, si)
}

func (a *App) ensureExportDestinationAllowed(dest, sourcePath string) error {
	if sameExportPath(dest, sourcePath) {
		return errors.New("export-target-is-source")
	}
	return nil
}

func (a *App) beginExport() bool {
	return a.exportBusy.CompareAndSwap(false, true)
}

func (a *App) endExport() {
	a.exportBusy.Store(false)
}

// SaveHtmlExport writes a self-contained HTML document to a user-chosen path.
// It never touches the open Markdown file, recents, drafts or the save
// allowlist; the destination is written atomically so a failed write leaves an
// existing target intact.
func (a *App) SaveHtmlExport(defaultName, html, sourcePath string) (string, error) {
	return a.saveExportBytes(defaultName, "html", sourcePath, []byte(html))
}

func (a *App) SaveZipExport(defaultName, encoded, sourcePath string) (string, error) {
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil || !bytes.HasPrefix(raw, []byte("PK\x03\x04")) {
		return "", errors.New("ZIP 数据无效")
	}
	return a.saveExportBytes(defaultName, "zip", sourcePath, raw)
}

func (a *App) saveExportBytes(defaultName, ext, sourcePath string, data []byte) (string, error) {
	if !a.beginExport() {
		return "", errors.New("export-busy")
	}
	defer a.endExport()
	dest, err := a.pickExportDestination("导出 "+strings.ToUpper(ext), sanitizeExportName(defaultName, ext), "*."+ext)
	if err != nil {
		return "", err
	}
	if dest == "" {
		return "", nil
	}
	if err := a.ensureExportDestinationAllowed(dest, sourcePath); err != nil {
		return "", err
	}
	if err := writeFileAtomic(dest, data); err != nil {
		return "", fmt.Errorf("export-write-failed: %w", err)
	}
	return dest, nil
}

// SavePdfExport renders the paginated PDF HTML through the desktop renderer
// (Microsoft Edge headless Chromium) and atomically writes the resulting PDF.
func (a *App) SavePdfExport(defaultName, html, sourcePath string) (string, error) {
	if !a.beginExport() {
		return "", errors.New("export-busy")
	}
	defer a.endExport()
	dest, err := a.pickExportDestination("导出 PDF", sanitizeExportName(defaultName, "pdf"), "*.pdf")
	if err != nil {
		return "", err
	}
	if dest == "" {
		return "", nil
	}
	if err := a.ensureExportDestinationAllowed(dest, sourcePath); err != nil {
		return "", err
	}
	renderer := a.pdfRenderer
	if renderer == nil {
		renderer = renderPdfWithEdge
	}
	raw, err := renderer(html)
	if err != nil {
		return "", fmt.Errorf("export-render-failed: %w", err)
	}
	if !bytes.HasPrefix(raw, []byte("%PDF-")) {
		return "", errors.New("export-render-failed: renderer did not produce a PDF")
	}
	if err := writeFileAtomic(dest, raw); err != nil {
		return "", fmt.Errorf("export-write-failed: %w", err)
	}
	return dest, nil
}

func findEdgeBrowser() (string, error) {
	var candidates []string
	for _, root := range []string{
		os.Getenv("ProgramFiles(x86)"),
		os.Getenv("ProgramFiles"),
		os.Getenv("ProgramW6432"),
		os.Getenv("LOCALAPPDATA"),
	} {
		if root == "" {
			continue
		}
		candidates = append(candidates, filepath.Join(root, "Microsoft", "Edge", "Application", "msedge.exe"))
	}
	if p, err := exec.LookPath("msedge.exe"); err == nil {
		candidates = append(candidates, p)
	}
	for _, c := range candidates {
		if st, err := os.Stat(c); err == nil && !st.IsDir() {
			return c, nil
		}
	}
	return "", errors.New("pdf-renderer-unavailable")
}

func edgeFileURL(path string) string {
	u := url.URL{Scheme: "file", Path: "/" + strings.TrimPrefix(filepath.ToSlash(path), "/")}
	return u.String()
}

// renderPdfWithEdge prints a self-contained HTML document to PDF using the
// Chromium engine that already ships with Windows (Microsoft Edge headless).
// The HTML must be offline-safe; CSP in the document also blocks all fetches.
func renderPdfWithEdge(html string) ([]byte, error) {
	edge, err := findEdgeBrowser()
	if err != nil {
		return nil, err
	}
	dir, err := os.MkdirTemp("", "simplify2md-pdf-*")
	if err != nil {
		return nil, fmt.Errorf("pdf-render-failed: %w", err)
	}
	defer os.RemoveAll(dir)
	htmlPath := filepath.Join(dir, "export.html")
	if err := os.WriteFile(htmlPath, []byte(html), 0o600); err != nil {
		return nil, fmt.Errorf("pdf-render-failed: %w", err)
	}
	profile := filepath.Join(dir, "profile")
	if err := os.MkdirAll(profile, 0o700); err != nil {
		return nil, fmt.Errorf("pdf-render-failed: %w", err)
	}
	pdfPath := filepath.Join(dir, "export.pdf")
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, edge,
		"--headless=new",
		"--disable-gpu",
		"--no-first-run",
		"--no-default-browser-check",
		"--disable-extensions",
		"--disable-sync",
		"--disable-background-networking",
		"--disable-component-update",
		"--user-data-dir="+profile,
		"--no-pdf-header-footer",
		"--print-to-pdf="+pdfPath,
		edgeFileURL(htmlPath),
	)
	var stderr bytes.Buffer
	cmd.Stdout = io.Discard
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		if ctx.Err() == context.DeadlineExceeded {
			return nil, errors.New("pdf-render-timeout")
		}
		tail := stderr.String()
		if len(tail) > 400 {
			tail = tail[len(tail)-400:]
		}
		return nil, fmt.Errorf("pdf-renderer-failed: %v (%s)", err, strings.TrimSpace(tail))
	}
	raw, err := os.ReadFile(pdfPath)
	if err != nil {
		return nil, fmt.Errorf("pdf-render-failed: %w", err)
	}
	if !bytes.HasPrefix(raw, []byte("%PDF-")) {
		return nil, errors.New("pdf-render-failed: renderer did not produce a PDF")
	}
	return raw, nil
}
