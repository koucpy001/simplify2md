package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

func TestWorkspaceThousandFiles(t *testing.T) {
	root := t.TempDir()
	payload := []byte("WVD\n" + strings.Repeat("a", 52425))
	for i := 0; i < 1000; i++ {
		if err := os.WriteFile(filepath.Join(root, fmt.Sprintf("资料 %04d.md", i)), payload, 0600); err != nil {
			t.Fatal(err)
		}
	}
	app := &App{}
	defer app.workspace.close()
	if err := app.workspace.selectRoot(root); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	items, err := app.ListWorkspace(root, "")
	elapsed := time.Since(start)
	t.Logf("1000 files: %v", elapsed)
	if err != nil || len(items) != 1000 || elapsed > time.Second {
		t.Fatal(len(items), err, elapsed)
	}
	for i, item := range items {
		content, err := app.ReadWorkspaceText(root, item.ID)
		if err != nil || !strings.Contains(content, "WVD") {
			t.Fatal(item, err)
		}
		if i == 0 {
			t.Logf("first hit including enumeration: %v", time.Since(start))
		}
	}
	t.Logf("50 MiB scan: %v", time.Since(start))
	if len(app.allowedWrites) != 0 || app.watcher != nil {
		t.Fatal("listing opened a document")
	}
}

func TestWorkspaceActiveWatcher(t *testing.T) {
	app := &App{}
	defer app.workspace.close()
	defer app.stopWatching()
	file := filepath.Join(t.TempDir(), "a.md")
	if err := os.WriteFile(file, []byte("hello"), 0600); err != nil {
		t.Fatal(err)
	}
	if err := app.SetWorkspaceDocuments(file, "", []string{file}); err == nil {
		t.Fatal("unopened path")
	}
	app.allowWrite(file)
	if err := app.SetWorkspaceDocuments(file, sha256Hex([]byte("hello")), []string{file}); err != nil || app.watcher == nil {
		t.Fatal("activation", err)
	}
	if err := app.SetWorkspaceDocuments("", "", nil); err != nil || app.watcher != nil {
		t.Fatal("close", err)
	}
}

func TestWorkspaceBoundary(t *testing.T) {
	root := t.TempDir()
	outside := t.TempDir()
	app := &App{}
	if _, err := app.ListWorkspace(root, ""); err == nil {
		t.Fatal("unselected root")
	}
	if err := app.workspace.selectRoot(root); err != nil {
		t.Fatal(err)
	}
	defer app.workspace.close()
	sub := filepath.Join(root, "中文 子目录")
	if err := os.Mkdir(sub, 0700); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"A.md", "b.MARKDOWN", "ignore.txt"} {
		if err := os.WriteFile(filepath.Join(sub, name), []byte("unchanged"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	for _, p := range []string{"..", "../other", outside, "中文 子目录/../..", "C:/", "missing"} {
		if _, err := app.ListWorkspace(root, p); err == nil {
			t.Errorf("accepted %s", p)
		}
	}
	if _, err := app.ListWorkspace(outside, ""); err == nil {
		t.Fatal("wrong root")
	}
	for _, target := range []string{outside, root} {
		link := filepath.Join(root, "link")
		err := os.Symlink(target, link)
		if err != nil && runtime.GOOS == "windows" {
			cmd := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
				"New-Item -ItemType Junction -Path $env:TEST_LINK -Target $env:TEST_TARGET -ErrorAction Stop")
			cmd.Env = append(os.Environ(), "TEST_LINK="+link, "TEST_TARGET="+target)
			err = cmd.Run()
		}
		if err != nil {
			t.Log("symlink unavailable", err)
			break
		}
		if _, err := app.ListWorkspace(root, "link"); err == nil {
			t.Fatal("followed link")
		}
		if err := os.Remove(link); err != nil {
			t.Fatal(err)
		}
	}
	entries, err := app.ListWorkspace(root, "中文 子目录")
	if err != nil || len(entries) != 2 {
		t.Fatal(entries, err)
	}
	if err := app.workspace.selectRoot(outside); err != nil {
		t.Fatal(err)
	}
	if _, err := app.ListWorkspace(root, ""); err == nil {
		t.Fatal("stale grant")
	}
}

func TestWorkspaceReadScope(t *testing.T) {
	root := t.TempDir()
	app := &App{}
	defer app.workspace.close()
	if err := app.workspace.selectRoot(root); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(root, "中文 子目录")
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	file := filepath.Join(dir, "a.MD")
	if err := os.WriteFile(file, []byte("正文"), 0600); err != nil {
		t.Fatal(err)
	}
	text, err := app.ReadWorkspaceText(root, file)
	if err != nil || text != "正文" || app.canWrite(file) || app.watcher != nil {
		t.Fatal(text, err)
	}
	for _, bad := range []string{filepath.Join(root, "a.txt"), filepath.Join(t.TempDir(), "a.md"), dir} {
		if _, err := app.ReadWorkspaceText(root, bad); err == nil {
			t.Fatal(bad)
		}
	}
	app.workspace.close()
	if _, err := app.ReadWorkspaceText(root, file); err == nil {
		t.Fatal("revoked")
	}
}
