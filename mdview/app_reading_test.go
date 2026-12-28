package main

import (
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestSetImmersiveTogglesFullscreenAndDeduplicates(t *testing.T) {
	app := NewApp()
	var calls []bool
	app.fullscreenFn = func(enabled bool) error {
		calls = append(calls, enabled)
		return nil
	}
	if err := app.SetImmersive(true, false); err != nil {
		t.Fatal(err)
	}
	// Repeated enabled calls (keep-awake preference changes) are no-ops.
	if err := app.SetImmersive(true, true); err != nil {
		t.Fatal(err)
	}
	if err := app.SetImmersive(false, false); err != nil {
		t.Fatal(err)
	}
	// Leaving a non-immersive window does not unfullscreen.
	if err := app.SetImmersive(false, false); err != nil {
		t.Fatal(err)
	}
	if len(calls) != 2 || !calls[0] || calls[1] {
		t.Fatalf("fullscreen calls = %v, want [true false]", calls)
	}

	failing := NewApp()
	failing.fullscreenFn = func(enabled bool) error {
		if enabled {
			return errors.New("denied")
		}
		return nil
	}
	if err := failing.SetImmersive(true, false); err == nil {
		t.Fatal("expected fullscreen error to propagate")
	}
	// A failed enter must not leave the dedupe flag stuck on.
	if failing.fullscreenActive.Load() {
		t.Fatal("fullscreenActive should roll back after a failed enter")
	}
}

func TestLoadImageForSrcIncludesFileSize(t *testing.T) {
	dir := t.TempDir()
	mdPath := filepath.Join(dir, "doc.md")
	imgPath := filepath.Join(dir, "images", "pic.png")
	if err := os.MkdirAll(filepath.Dir(imgPath), 0o755); err != nil {
		t.Fatal(err)
	}
	img := []byte{0x89, 'P', 'N', 'G', 1, 2, 3}
	if err := os.WriteFile(mdPath, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(imgPath, img, 0o644); err != nil {
		t.Fatal(err)
	}
	res, err := NewApp().LoadImageForSrc("images/pic.png", mdPath, "")
	if err != nil {
		t.Fatal(err)
	}
	if res.Size != int64(len(img)) || res.Mime != "image/png" || res.B64 == "" {
		t.Fatalf("unexpected image result: %+v", res)
	}
}

func TestSaveImageAsValidationCopyAndCancel(t *testing.T) {
	dir := t.TempDir()
	mdPath := filepath.Join(dir, "doc.md")
	imgPath := filepath.Join(dir, "images", "pic.png")
	if err := os.MkdirAll(filepath.Dir(imgPath), 0o755); err != nil {
		t.Fatal(err)
	}
	img := []byte("raw-image-bytes-\x00\x01")
	if err := os.WriteFile(mdPath, []byte("# doc"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(imgPath, img, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "images", "notes.txt"), []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}

	// Without opening/saving the document, relative image operations are refused.
	unopened := NewApp()
	unopened.saveImageDialog = func(defaultName, pattern string) (string, error) {
		t.Fatal("dialog must not open for a refused path")
		return "", nil
	}
	if _, err := unopened.SaveImageAs("images/pic.png", mdPath, "", "pic.png"); err == nil ||
		!strings.Contains(err.Error(), "path not permitted") {
		t.Fatalf("expected path not permitted, got %v", err)
	}

	app := NewApp()
	if _, err := app.ReadFileAt(mdPath); err != nil {
		t.Fatal(err)
	}
	var seenName, seenPattern string
	app.saveImageDialog = func(defaultName, pattern string) (string, error) {
		seenName, seenPattern = defaultName, pattern
		return filepath.Join(dir, "copy.png"), nil
	}
	dest, err := app.SaveImageAs("images/pic.png", mdPath, "", "images/pic.png")
	if err != nil {
		t.Fatal(err)
	}
	if dest != filepath.Join(dir, "copy.png") || seenName != "pic.png" || seenPattern != "*.png" {
		t.Fatalf("dest=%q name=%q pattern=%q", dest, seenName, seenPattern)
	}
	got, err := os.ReadFile(dest)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(img) {
		t.Fatalf("copied bytes mismatch: %q", got)
	}

	// Cancel returns empty path and no error.
	app.saveImageDialog = func(defaultName, pattern string) (string, error) { return "", nil }
	if dest, err := app.SaveImageAs("images/pic.png", mdPath, "", "pic.png"); err != nil || dest != "" {
		t.Fatalf("cancel dest=%q err=%v", dest, err)
	}

	// Unsupported extension is rejected before asking for a destination.
	app.saveImageDialog = func(defaultName, pattern string) (string, error) {
		t.Fatal("dialog must not open for unsupported formats")
		return "", nil
	}
	if _, err := app.SaveImageAs("images/notes.txt", mdPath, "", "notes.txt"); err == nil ||
		!strings.HasPrefix(err.Error(), "image-unsupported-format") {
		t.Fatalf("expected unsupported format, got %v", err)
	}
	if _, err := app.SaveImageAs("images/missing.png", mdPath, "", "missing.png"); err == nil ||
		!strings.HasPrefix(err.Error(), "image-missing") {
		t.Fatalf("expected missing image, got %v", err)
	}

	// A write failure surfaces a stable token and dialog errors propagate.
	app.saveImageDialog = func(defaultName, pattern string) (string, error) {
		return filepath.Join(dir, "missing-dir", "copy.png"), nil
	}
	if _, err := app.SaveImageAs("images/pic.png", mdPath, "", "pic.png"); err == nil ||
		!strings.HasPrefix(err.Error(), "image-save-failed") {
		t.Fatalf("expected image-save-failed, got %v", err)
	}
	app.saveImageDialog = func(defaultName, pattern string) (string, error) {
		return "", errors.New("dialog failed")
	}
	if _, err := app.SaveImageAs("images/pic.png", mdPath, "", "pic.png"); err == nil ||
		!strings.Contains(err.Error(), "dialog failed") {
		t.Fatalf("expected dialog error, got %v", err)
	}
}

func TestRevealImageValidatesAndResolves(t *testing.T) {
	dir := t.TempDir()
	mdPath := filepath.Join(dir, "doc.md")
	imgPath := filepath.Join(dir, "images", "pic.png")
	if err := os.MkdirAll(filepath.Dir(imgPath), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(mdPath, []byte("# doc"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(imgPath, []byte("png"), 0o644); err != nil {
		t.Fatal(err)
	}
	app := NewApp()
	var revealed string
	app.revealFn = func(abs string) error {
		revealed = abs
		return nil
	}
	if err := app.RevealImage("images/pic.png", mdPath, ""); err == nil ||
		!strings.Contains(err.Error(), "path not permitted") {
		t.Fatalf("expected refusal for unopened document, got %v", err)
	}
	if _, err := app.ReadFileAt(mdPath); err != nil {
		t.Fatal(err)
	}
	if err := app.RevealImage("images/pic.png", mdPath, ""); err != nil {
		t.Fatal(err)
	}
	if revealed != filepath.Clean(imgPath) {
		t.Fatalf("revealed = %q, want %q", revealed, filepath.Clean(imgPath))
	}
	// Absolute supported image source works even without a document path.
	revealed = ""
	if err := app.RevealImage(imgPath, "", ""); err != nil {
		t.Fatal(err)
	}
	if revealed != filepath.Clean(imgPath) {
		t.Fatalf("absolute reveal = %q", revealed)
	}
	// A directory named like an image is rejected (not a regular file).
	dirImage := filepath.Join(dir, "dir.png")
	if err := os.Mkdir(dirImage, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := app.RevealImage(dirImage, "", ""); err == nil || !strings.HasPrefix(err.Error(), "image-load-failed") {
		t.Fatalf("expected non-regular file refusal, got %v", err)
	}
}
