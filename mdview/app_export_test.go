package main

import (
	"bytes"
	"encoding/base64"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestZipExportGuardAndBinaryPayload(t *testing.T) {
	app := NewApp()
	dest := filepath.Join(t.TempDir(), "论文.zip")
	app.exportDialog = func(_, name, pattern string) (string, error) {
		if name != "论文.zip" || pattern != "*.zip" {
			t.Fatalf("wrong zip dialog: %q %q", name, pattern)
		}
		return dest, nil
	}
	payload := []byte("PK\x03\x04\x00\xff")
	b64 := base64.StdEncoding.EncodeToString(payload)
	if _, err := app.SaveZipExport("论文.zip", b64, dest); err == nil {
		t.Fatal("allowed overwriting source")
	}
	if _, err := app.SaveZipExport("论文.zip", b64, ""); err != nil {
		t.Fatal(err)
	}
	if data, err := os.ReadFile(dest); err != nil || !bytes.Equal(data, payload) {
		t.Fatalf("zip changed: %v", err)
	}
}

func TestSaveHtmlExportWritesAtomicallyWithoutTouchingSource(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "note.md")
	if err := os.WriteFile(source, []byte("# 原文\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	app := NewApp()
	app.configDir = t.TempDir()
	app.draftDir = t.TempDir()
	dest := filepath.Join(dir, "note.html")
	var gotTitle, gotName, gotPattern string
	app.exportDialog = func(title, defaultName, pattern string) (string, error) {
		gotTitle, gotName, gotPattern = title, defaultName, pattern
		return dest, nil
	}
	html := "<!DOCTYPE html><html><body>导出</body></html>"
	got, err := app.SaveHtmlExport("dir/sub\\note?.html", html, source)
	if err != nil {
		t.Fatalf("SaveHtmlExport: %v", err)
	}
	if got != dest {
		t.Fatalf("dest = %q want %q", got, dest)
	}
	if gotName != "note_.html" || gotPattern != "*.html" || !strings.Contains(gotTitle, "HTML") {
		t.Fatalf("dialog args title=%q name=%q pattern=%q", gotTitle, gotName, gotPattern)
	}
	raw, err := os.ReadFile(dest)
	if err != nil || string(raw) != html {
		t.Fatalf("exported bytes = %q err=%v", raw, err)
	}
	orig, _ := os.ReadFile(source)
	if string(orig) != "# 原文\n" {
		t.Fatalf("source changed: %q", orig)
	}
	if recents := app.GetRecents(); len(recents) != 0 {
		t.Fatalf("export must not touch recents: %v", recents)
	}
	if app.canWrite(dest) {
		t.Fatal("export destination must not be added to the markdown write allowlist")
	}
}

func TestSaveHtmlExportCancelSourceGuardAndDialogError(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "note.md")
	if err := os.WriteFile(source, []byte("original"), 0o644); err != nil {
		t.Fatal(err)
	}
	app := NewApp()

	app.exportDialog = func(string, string, string) (string, error) { return "", nil }
	dest, err := app.SaveHtmlExport("note.html", "<html></html>", source)
	if err != nil || dest != "" {
		t.Fatalf("cancel dest=%q err=%v", dest, err)
	}

	app.exportDialog = func(string, string, string) (string, error) { return source, nil }
	if _, err := app.SaveHtmlExport("note.html", "OVERWRITE", source); err == nil || !strings.Contains(err.Error(), "export-target-is-source") {
		t.Fatalf("expected source guard, got %v", err)
	}
	orig, _ := os.ReadFile(source)
	if string(orig) != "original" {
		t.Fatalf("source overwritten: %q", orig)
	}

	app.exportDialog = func(string, string, string) (string, error) { return "", errors.New("dialog failed") }
	if _, err := app.SaveHtmlExport("note.html", "<html></html>", source); err == nil || !strings.Contains(err.Error(), "dialog failed") {
		t.Fatalf("expected dialog error, got %v", err)
	}
}

func TestSaveHtmlExportWriteFailureAndBusyGuard(t *testing.T) {
	app := NewApp()
	app.exportDialog = func(string, string, string) (string, error) {
		return filepath.Join(t.TempDir(), "missing", "out.html"), nil
	}
	if _, err := app.SaveHtmlExport("out.html", "<html></html>", ""); err == nil || !strings.HasPrefix(err.Error(), "export-write-failed") {
		t.Fatalf("expected export-write-failed, got %v", err)
	}
	// Busy flag must be released after a failure.
	if app.exportBusy.Load() {
		t.Fatal("exportBusy stuck after failure")
	}

	entered := make(chan struct{})
	release := make(chan struct{})
	app.exportDialog = func(string, string, string) (string, error) {
		close(entered)
		<-release
		return filepath.Join(t.TempDir(), "ok.html"), nil
	}
	done := make(chan error, 1)
	go func() {
		_, err := app.SaveHtmlExport("out.html", "<html></html>", "")
		done <- err
	}()
	<-entered
	if _, err := app.SaveHtmlExport("out.html", "<html></html>", ""); err == nil || !strings.Contains(err.Error(), "export-busy") {
		t.Fatalf("expected export-busy, got %v", err)
	}
	close(release)
	if err := <-done; err != nil {
		t.Fatalf("first export failed: %v", err)
	}
}

func TestSavePdfExportRendersWritesAndPreservesTargetOnFailure(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "note.md")
	if err := os.WriteFile(source, []byte("source"), 0o644); err != nil {
		t.Fatal(err)
	}
	dest := filepath.Join(dir, "note.pdf")
	if err := os.WriteFile(dest, []byte("OLD"), 0o644); err != nil {
		t.Fatal(err)
	}
	app := NewApp()
	var renderedHTML string
	app.pdfRenderer = func(html string) ([]byte, error) {
		renderedHTML = html
		return []byte("%PDF-1.7\nreal-pdf-bytes"), nil
	}
	app.exportDialog = func(title, defaultName, pattern string) (string, error) {
		if !strings.Contains(title, "PDF") || defaultName != "note.pdf" || pattern != "*.pdf" {
			t.Fatalf("dialog args title=%q name=%q pattern=%q", title, defaultName, pattern)
		}
		return dest, nil
	}
	got, err := app.SavePdfExport("note.pdf", "<html>pdf</html>", source)
	if err != nil {
		t.Fatalf("SavePdfExport: %v", err)
	}
	if got != dest || renderedHTML != "<html>pdf</html>" {
		t.Fatalf("dest=%q html=%q", got, renderedHTML)
	}
	raw, _ := os.ReadFile(dest)
	if string(raw) != "%PDF-1.7\nreal-pdf-bytes" {
		t.Fatalf("pdf bytes = %q", raw)
	}
	if _, err := os.Stat(source); err != nil {
		t.Fatalf("source vanished: %v", err)
	}

	// Renderer failure must leave an existing destination intact.
	app.pdfRenderer = func(string) ([]byte, error) { return nil, errors.New("renderer boom") }
	if _, err := app.SavePdfExport("note.pdf", "<html></html>", source); err == nil || !strings.HasPrefix(err.Error(), "export-render-failed") {
		t.Fatalf("expected export-render-failed, got %v", err)
	}
	raw, _ = os.ReadFile(dest)
	if string(raw) != "%PDF-1.7\nreal-pdf-bytes" {
		t.Fatalf("existing pdf damaged on render failure: %q", raw)
	}

	// A renderer that returns non-PDF bytes is rejected for the same reason.
	if err := os.WriteFile(dest, []byte("KEEP"), 0o644); err != nil {
		t.Fatal(err)
	}
	app.pdfRenderer = func(string) ([]byte, error) { return []byte("not a pdf"), nil }
	if _, err := app.SavePdfExport("note.pdf", "<html></html>", source); err == nil || !strings.HasPrefix(err.Error(), "export-render-failed") {
		t.Fatalf("expected export-render-failed for invalid output, got %v", err)
	}
	raw, _ = os.ReadFile(dest)
	if string(raw) != "KEEP" {
		t.Fatalf("existing pdf overwritten by invalid render: %q", raw)
	}
}

func TestSavePdfExportCancelAndSourceGuardSkipRenderer(t *testing.T) {
	dir := t.TempDir()
	source := filepath.Join(dir, "note.md")
	if err := os.WriteFile(source, []byte("source"), 0o644); err != nil {
		t.Fatal(err)
	}
	app := NewApp()
	calls := 0
	app.pdfRenderer = func(string) ([]byte, error) {
		calls++
		return []byte("%PDF-1.7\nok"), nil
	}
	app.exportDialog = func(string, string, string) (string, error) { return "", nil }
	if dest, err := app.SavePdfExport("note.pdf", "<html></html>", source); err != nil || dest != "" || calls != 0 {
		t.Fatalf("cancel dest=%q err=%v calls=%d", dest, err, calls)
	}
	app.exportDialog = func(string, string, string) (string, error) { return source, nil }
	if _, err := app.SavePdfExport("note.pdf", "<html></html>", source); err == nil || !strings.Contains(err.Error(), "export-target-is-source") {
		t.Fatalf("expected source guard, got %v", err)
	}
	if calls != 0 {
		t.Fatalf("renderer called %d times on rejected destinations", calls)
	}
}

func TestSavePdfExportWriteFailureLeavesNoTargetChange(t *testing.T) {
	app := NewApp()
	app.pdfRenderer = func(string) ([]byte, error) { return []byte("%PDF-1.7\nok"), nil }
	dest := filepath.Join(t.TempDir(), "missing", "out.pdf")
	app.exportDialog = func(string, string, string) (string, error) { return dest, nil }
	if _, err := app.SavePdfExport("out.pdf", "<html></html>", ""); err == nil || !strings.HasPrefix(err.Error(), "export-write-failed") {
		t.Fatalf("expected export-write-failed, got %v", err)
	}
	if _, err := os.Stat(dest); !os.IsNotExist(err) {
		t.Fatalf("unexpected target after failed write: %v", err)
	}
}

func TestRenderPdfWithEdgeProducesRealPdf(t *testing.T) {
	if _, err := findEdgeBrowser(); err != nil {
		t.Skip("Microsoft Edge not available in this environment")
	}
	html := `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
@page{size:A4;margin:0}body{margin:0}.pdf-page{width:210mm;height:296.8mm;box-sizing:border-box;padding:15mm;break-after:page}
.pdf-page:last-child{break-after:auto}h1{font-size:24px}</style></head><body>
<div class="pdf-page"><h1>中文 PDF 测试</h1><p>simplify2md export</p></div>
<div class="pdf-page"><h1>第二页</h1><p>Page 2</p></div></body></html>`
	raw, err := renderPdfWithEdge(html)
	if err != nil {
		t.Fatalf("renderPdfWithEdge: %v", err)
	}
	if !bytes.HasPrefix(raw, []byte("%PDF-")) || len(raw) < 500 {
		t.Fatalf("unexpected PDF output: len=%d prefix=%q", len(raw), raw[:min(5, len(raw))])
	}
}
