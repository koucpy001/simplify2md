package main

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"golang.org/x/text/encoding/simplifiedchinese"
)

func newSafetyApp(t *testing.T) *App {
	t.Helper()
	a := NewApp()
	a.configDir = t.TempDir()
	a.draftDir = t.TempDir()
	return a
}

func sha256HexForTest(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

func writeSafetyFile(t *testing.T, dir, name, content string) string {
	t.Helper()
	p := filepath.Join(dir, name)
	if err := os.WriteFile(p, []byte(content), 0644); err != nil {
		t.Fatal(err)
	}
	return p
}

func TestReadFileAtReturnsContentSHA256(t *testing.T) {
	a := newSafetyApp(t)
	p := writeSafetyFile(t, t.TempDir(), "note.md", "hello 世界\n")
	got, err := a.ReadFileAt(p)
	if err != nil {
		t.Fatalf("ReadFileAt: %v", err)
	}
	want := sha256HexForTest([]byte("hello 世界\n"))
	if got.Sha256 != want {
		t.Fatalf("sha256 = %q, want %q", got.Sha256, want)
	}
}

func TestGetFileStateExistingMissingAndSameLengthRewrite(t *testing.T) {
	a := newSafetyApp(t)
	dir := t.TempDir()
	p := writeSafetyFile(t, dir, "a.md", "abcd")

	state, err := a.GetFileState(p)
	if err != nil {
		t.Fatalf("GetFileState existing: %v", err)
	}
	if !state.Exists || state.Size != 4 || state.Sha256 != sha256HexForTest([]byte("abcd")) {
		t.Fatalf("unexpected state: %+v", state)
	}

	// Same length, different bytes: mtime alone could not detect this.
	if err := os.WriteFile(p, []byte("abce"), 0644); err != nil {
		t.Fatal(err)
	}
	changed, err := a.GetFileState(p)
	if err != nil {
		t.Fatalf("GetFileState changed: %v", err)
	}
	if !changed.Exists || changed.Size != state.Size {
		t.Fatalf("expected same size after rewrite: %+v", changed)
	}
	if changed.Sha256 == state.Sha256 {
		t.Fatal("same-length rewrite must change the content hash")
	}

	missing, err := a.GetFileState(filepath.Join(dir, "gone.md"))
	if err != nil {
		t.Fatalf("GetFileState missing: %v", err)
	}
	if missing.Exists || missing.Sha256 != "" || missing.Size != 0 {
		t.Fatalf("missing state = %+v", missing)
	}
}

func TestGetFileStateRejectsBlankAndUnreadablePaths(t *testing.T) {
	a := newSafetyApp(t)
	if _, err := a.GetFileState(""); err == nil {
		t.Fatal("blank path must error")
	}
	if _, err := a.GetFileState(t.TempDir()); err == nil {
		t.Fatal("directory path must report a read error, not look like a file")
	}
}

func TestBackupHistoryRoundTripPreservesEncodingAndNewline(t *testing.T) {
	a := newSafetyApp(t)
	dir := t.TempDir()
	p := writeSafetyFile(t, dir, "gbk.md", "placeholder")

	original := "第一行\n第二行\n"
	encoded, err := simplifiedchinese.GB18030.NewEncoder().Bytes([]byte(original))
	if err != nil {
		t.Fatal(err)
	}
	raw := strings.ReplaceAll(string(encoded), "\n", "\r\n")
	if err := os.WriteFile(p, []byte(raw), 0644); err != nil {
		t.Fatal(err)
	}
	if err := a.CreateBackup(p); err != nil {
		t.Fatalf("CreateBackup: %v", err)
	}
	list, err := a.ListBackups(p)
	if err != nil {
		t.Fatalf("ListBackups: %v", err)
	}
	if len(list) != 1 {
		t.Fatalf("expected 1 backup, got %+v", list)
	}
	if !backupIDRe.MatchString(list[0].ID) || list[0].Size != int64(len(raw)) {
		t.Fatalf("bad backup metadata: %+v", list[0])
	}
	got, err := a.LoadBackup(p, list[0].ID)
	if err != nil {
		t.Fatalf("LoadBackup: %v", err)
	}
	if got.Content != "第一行\r\n第二行\r\n" {
		t.Fatalf("content mismatch: %q", got.Content)
	}
	if got.Encoding != "gb18030" || got.Newline != "crlf" {
		t.Fatalf("encoding/newline = %q/%q", got.Encoding, got.Newline)
	}
	if got.ID != list[0].ID || got.CreatedAt != list[0].CreatedAt {
		t.Fatalf("backup identity mismatch: %+v vs %+v", got, list[0])
	}
}

func TestBackupHistoryRetainsFiveNewestAndIsolatesDocuments(t *testing.T) {
	a := newSafetyApp(t)
	dir := t.TempDir()
	p := writeSafetyFile(t, dir, "note.md", "v0")
	other := writeSafetyFile(t, dir, "other.md", "other")

	if err := a.CreateBackup(other); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 7; i++ {
		if err := os.WriteFile(p, []byte(strings.Repeat("x", i)), 0644); err != nil {
			t.Fatal(err)
		}
		if err := a.CreateBackup(p); err != nil {
			t.Fatalf("CreateBackup %d: %v", i, err)
		}
	}
	list, err := a.ListBackups(p)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 5 {
		t.Fatalf("retention expected 5 backups, got %d: %+v", len(list), list)
	}
	for i := 1; i < len(list); i++ {
		if len(list[i-1].ID) < len(list[i].ID) ||
			(len(list[i-1].ID) == len(list[i].ID) && list[i-1].ID <= list[i].ID) {
			t.Fatalf("backups must be newest-first: %+v", list)
		}
	}
	newest, err := a.LoadBackup(p, list[0].ID)
	if err != nil {
		t.Fatal(err)
	}
	if newest.Content != "xxxxxxx" {
		t.Fatalf("newest content = %q", newest.Content)
	}
	// The other document keeps its own single backup.
	otherList, err := a.ListBackups(other)
	if err != nil || len(otherList) != 1 {
		t.Fatalf("other document backups = %+v, err=%v", otherList, err)
	}
}

func TestBackupIDsRejectTraversalAndMissingFileIsNoop(t *testing.T) {
	a := newSafetyApp(t)
	dir := t.TempDir()
	p := writeSafetyFile(t, dir, "note.md", "safe")
	if err := a.CreateBackup(p); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{"../secret", "1/2", "abc", "", "123456789012345678901234"} {
		if _, err := a.LoadBackup(p, id); err == nil {
			t.Fatalf("invalid backup id %q must be rejected", id)
		}
	}
	missing := filepath.Join(dir, "gone.md")
	if err := a.CreateBackup(missing); err != nil {
		t.Fatalf("missing file backup should be a no-op: %v", err)
	}
	list, err := a.ListBackups(missing)
	if err != nil || len(list) != 0 {
		t.Fatalf("missing file backups = %+v, err=%v", list, err)
	}
	if err := a.CreateBackup(""); err == nil {
		t.Fatal("empty path must be rejected")
	}
	if err := a.CreateBackup(dir); err == nil {
		t.Fatal("directory must not be backed up as a document")
	}
}
