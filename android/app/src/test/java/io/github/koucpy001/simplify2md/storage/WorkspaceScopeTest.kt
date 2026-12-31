package io.github.koucpy001.simplify2md.storage

import io.github.koucpy001.simplify2md.bridge.BridgeException
import org.junit.Assert.*
import org.junit.Test

class WorkspaceScopeTest {
    private val root = "primary:论文"
    private val tree = "content://tree"

    @Test fun onlySelectedPersistedReadGrant() {
        for ((selected, readable) in listOf(null to true, "other" to true, tree to false)) {
            assertThrows(BridgeException::class.java) {
                WorkspaceScope.requireGrant(selected, tree, readable)
            }
        }
        WorkspaceScope.requireGrant(tree, tree, true)
    }

    @Test fun searchOnlyReadsMarkdownUnderCurrentRoot() {
        WorkspaceScope.markdown(root, "$root/子目录/a.MD")
        for (bad in listOf("", "primary:外部/a.md", "$root/../a.md", "$root/a.png")) {
            assertThrows(BridgeException::class.java) { WorkspaceScope.markdown(root, bad) }
        }
    }

    @Test fun directoriesAndChildrenCannotEscape() {
        assertEquals(root, WorkspaceScope.directory(root, ""))
        assertEquals("$root/A B", WorkspaceScope.directory(root, "$root/A B"))
        for (bad in listOf("primary:论文2", "$root/../外部", "$root//x", "$root/./doc", "$root/..", "other:论文")) {
            assertThrows(BridgeException::class.java) { WorkspaceScope.directory(root, bad) }
        }
        assertFalse(WorkspaceScope.directChild(root, root))
        assertFalse(WorkspaceScope.directChild(root, "$root/a/b"))
        assertFalse(WorkspaceScope.directChild(root, "$root/.."))
        assertTrue(WorkspaceScope.directChild(root, "$root/a.md"))
        assertTrue(WorkspaceScope.directChild("primary:", "primary:a.md"))
    }
}
