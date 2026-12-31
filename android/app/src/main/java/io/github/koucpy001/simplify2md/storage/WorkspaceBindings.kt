package io.github.koucpy001.simplify2md.storage

import android.app.Activity
import io.github.koucpy001.simplify2md.encoding.EncodingCodec
import io.github.koucpy001.simplify2md.encoding.CommonHanStatisticDetector
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import io.github.koucpy001.simplify2md.bridge.Bridge
import io.github.koucpy001.simplify2md.bridge.BridgeException
import io.github.koucpy001.simplify2md.bridge.BridgeMethods
import io.github.koucpy001.simplify2md.image.AndroidTreeLauncher
import io.github.koucpy001.simplify2md.image.ImageTreeAssociation
import io.github.koucpy001.simplify2md.image.TreeGrantResult
import kotlinx.coroutines.sync.Mutex
import org.json.JSONArray
import org.json.JSONObject

class WorkspaceBindings(activity: Activity) {
    private val resolver = activity.contentResolver
    private val prefs = activity.getSharedPreferences("workspace", Activity.MODE_PRIVATE)
    private val picker = AndroidTreeLauncher(activity, 0x5AF4, readOnly = true)
    private val picking = Mutex()

    fun onActivityResult(code: Int, result: Int, data: Intent?) = picker.onActivityResult(code, result, data)

    fun registerOn(bridge: Bridge, onSelected: (String) -> Unit) {
        bridge.registerHandler(BridgeMethods.PICK_WORKSPACE) {
            if (!picking.tryLock()) throw BridgeException("workspace-busy")
            try {
                val choice = picker.launchTreePicker()
                if (choice is TreeGrantResult.Granted) select(Uri.parse(choice.treeUri)).also(onSelected) else ""
            } finally {
                picking.unlock()
            }
        }
        bridge.registerHandler(BridgeMethods.READ_WORKSPACE_TEXT) { args ->
            val tree = Uri.parse(args.getString(0))
            checkGrant(tree)
            val file = Uri.parse(args.getString(1))
            val id = DocumentsContract.getDocumentId(file)
            WorkspaceScope.markdown(DocumentsContract.getTreeDocumentId(tree), id)
            if (file != DocumentsContract.buildDocumentUriUsingTree(tree, id)) throw BridgeException("workspace-permission")
            val bytes = AndroidDocumentContentReader(resolver).read(file.toString())
            checkGrant(tree)
            EncodingCodec.decode(bytes, CommonHanStatisticDetector).content
        }
        bridge.registerHandler(BridgeMethods.LIST_WORKSPACE) { args ->
            val tree = Uri.parse(args.getString(0))
            try {
                checkGrant(tree)
                val entries = list(tree, args.optString(1))
                checkGrant(tree)
                entries
            } catch (_: SecurityException) {
                throw BridgeException("workspace-permission")
            } catch (_: java.io.FileNotFoundException) {
                throw BridgeException("workspace-unavailable")
            }
        }
    }

    private fun select(tree: Uri): String {
        if (tree.scheme != "content" || tree.authority != ImageTreeAssociation.EXTERNAL_STORAGE_AUTHORITY ||
            !DocumentsContract.isTreeUri(tree)
        ) throw BridgeException("workspace-unsupported")
        try {
            resolver.takePersistableUriPermission(tree, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        } catch (_: SecurityException) {
            throw BridgeException("workspace-permission")
        }
        if (!readable(tree)) throw BridgeException("workspace-permission")
        prefs.edit().putString("tree", tree.toString()).apply()
        return tree.toString()
    }

    private fun readable(tree: Uri) = resolver.persistedUriPermissions.any { it.uri == tree && it.isReadPermission }

    private fun checkGrant(tree: Uri) =
        WorkspaceScope.requireGrant(prefs.getString("tree", null), tree.toString(), readable(tree))

    private fun list(tree: Uri, directory: String): JSONArray {
        val parent = WorkspaceScope.directory(DocumentsContract.getTreeDocumentId(tree), directory)
        val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent)
        val columns = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE)
        val entries = JSONArray()
        val cursor = resolver.query(uri, columns, null, null, null) ?: throw BridgeException("workspace-unavailable")
        cursor.use {
            while (it.moveToNext()) {
                val id = it.getString(0) ?: continue
                val name = it.getString(1) ?: continue
                if (!WorkspaceScope.directChild(parent, id)) continue
                val folder = it.getString(2) == Document.MIME_TYPE_DIR
                if (!folder && !name.endsWith(".md", true) && !name.endsWith(".markdown", true)) continue
                val key = if (folder) id else DocumentsContract.buildDocumentUriUsingTree(tree, id).toString()
                entries.put(JSONObject().put("id", key).put("name", name).put("directory", folder))
            }
        }
        return entries
    }
}
