package io.github.koucpy001.simplify2md.bridge

/**
 * Explicit, immutable dispatch whitelist for [BridgeTransport].
 *
 * A call is dispatched only when its method name is a member of [WHITELIST];
 * every other name is rejected before any lookup happens. The set is written
 * out literally so no reflective or classpath-driven dispatch can widen it.
 *
 * The fixed cross-platform `@bridge` export set is 34 symbols: these 31 App
 * functions plus `BrowserOpenURL` (also a `__bridgeCall` method), and two that
 * do not travel through `__bridgeCall` — `EventsOn` (JS-local event registry)
 * and `notifyBridgeReady` (separate `__bridgeReady` interface method).
 * `SetStartupArgs` is exported by the Go binding but never called from the
 * frontend and is intentionally absent.
 */
object BridgeMethods {

    const val SET_WORKSPACE_DOCUMENTS = "SetWorkspaceDocuments"
    const val PICK_WORKSPACE = "PickWorkspace"
    const val READ_WORKSPACE_TEXT = "ReadWorkspaceText"
    const val LIST_WORKSPACE = "ListWorkspace"
    const val OPEN_FILE = "OpenFile"
    const val SAVE_FILE = "SaveFile"
    const val PICK_SAVE_PATH = "PickSavePath"
    const val LOAD_IMAGE_FOR_SRC = "LoadImageForSrc"
    const val READ_FILE_AT = "ReadFileAt"
    const val GET_RECENTS = "GetRecents"
    const val GET_STARTUP_FILE = "GetStartupFile"
    const val REMOVE_RECENT = "RemoveRecent"
    const val SET_DIRTY = "SetDirty"
    const val SET_TITLE = "SetTitle"
    const val CONFIRM_EXIT = "ConfirmExit"
    const val CHECK_FOR_UPDATE = "CheckForUpdate"
    const val SAVE_DRAFT = "SaveDraft"
    const val LOAD_DRAFT = "LoadDraft"
    const val LIST_DRAFTS = "ListDrafts"
    const val CLEAR_DRAFT = "ClearDraft"
    const val CLEAR_RECENTS = "ClearRecents"
    const val BROWSER_OPEN_URL = "BrowserOpenURL"
    const val GET_FILE_STATE = "GetFileState"
    const val CREATE_BACKUP = "CreateBackup"
    const val LIST_BACKUPS = "ListBackups"
    const val LOAD_BACKUP = "LoadBackup"
    const val SET_IMMERSIVE = "SetImmersive"
    const val SAVE_IMAGE_AS = "SaveImageAs"
    const val REVEAL_IMAGE = "RevealImage"
    const val SAVE_HTML_EXPORT = "SaveHtmlExport"
    const val SAVE_PDF_EXPORT = "SavePdfExport"
    const val SAVE_ZIP_EXPORT = "SaveZipExport"

    val WHITELIST: Set<String> = setOf(
        SET_WORKSPACE_DOCUMENTS,
        PICK_WORKSPACE,
        LIST_WORKSPACE,
        READ_WORKSPACE_TEXT,
        OPEN_FILE,
        SAVE_FILE,
        PICK_SAVE_PATH,
        LOAD_IMAGE_FOR_SRC,
        READ_FILE_AT,
        GET_RECENTS,
        GET_STARTUP_FILE,
        REMOVE_RECENT,
        SET_DIRTY,
        SET_TITLE,
        CONFIRM_EXIT,
        CHECK_FOR_UPDATE,
        SAVE_DRAFT,
        LOAD_DRAFT,
        LIST_DRAFTS,
        CLEAR_DRAFT,
        CLEAR_RECENTS,
        BROWSER_OPEN_URL,
        GET_FILE_STATE,
        CREATE_BACKUP,
        LIST_BACKUPS,
        LOAD_BACKUP,
        SET_IMMERSIVE,
        SAVE_IMAGE_AS,
        REVEAL_IMAGE,
        SAVE_HTML_EXPORT,
        SAVE_PDF_EXPORT,
        SAVE_ZIP_EXPORT,
    )

    /** The 31 App functions of the fixed export set; `BrowserOpenURL` is not counted. */
    const val APP_FUNCTION_COUNT = 31

    fun isKnown(method: String): Boolean = WHITELIST.contains(method)
}
