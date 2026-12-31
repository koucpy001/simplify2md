package io.github.koucpy001.simplify2md.storage

import io.github.koucpy001.simplify2md.bridge.BridgeException

// Only local ExternalStorageProvider IDs have path semantics. SAF has already decoded them.
object WorkspaceScope {
    fun requireGrant(selected: String?, requested: String, readable: Boolean) {
        if (selected != requested || !readable) throw BridgeException("workspace-permission")
    }

    private fun prefix(parent: String) = if (parent.endsWith(':') && '/' !in parent && parent.count { it == ':' } == 1) parent else "$parent/"
    private fun valid(part: String) = part.isNotEmpty() && part != "." && part != ".." && '\\' !in part && '\u0000' !in part

    fun directory(root: String, id: String): String {
        if (id.isEmpty()) return root
        val start = prefix(root)
        if (!id.startsWith(start) || !id.removePrefix(start).split('/').all(::valid)) {
            throw BridgeException("workspace-permission")
        }
        return id
    }

    fun markdown(root: String, id: String) {
        if (!id.endsWith(".md", true) && !id.endsWith(".markdown", true)) throw BridgeException("workspace-permission")
        directory(root, id)
    }

    fun directChild(parent: String, id: String): Boolean {
        val start = prefix(parent)
        val child = id.removePrefix(start)
        return id.startsWith(start) && '/' !in child && valid(child)
    }
}
