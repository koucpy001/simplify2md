// Android `@bridge` implementation: the native WebView shell.
//
// This module is the alias target only for Vite builds run with
// `--mode android` (see vite.config.ts), and it is the reason the packaged
// bundle contains the greppable marker `__bridgeCall` (asserted by
// .github/workflows/android-ci.yml). The default desktop bundle never includes
// this file and therefore never references window.__bridge*.
//
// Transport contract, owned by android/app/src/main/java/.../bridge/Bridge.kt:
//   JS   -> Kotlin : window.__bridge.__bridgeCall(requestId, method, argsJson)  (void)
//                    window.__bridge.__bridgeReady()
//   Kotlin -> JS   : window.__bridgeResolve(requestId, json)
//                    window.__bridgeReject(requestId, message)
//                    window.__bridgeEmit(name, payloadJson)
//                    window.__bridgeReset()
//
// The 34 exported symbols are identical to bridge.wails.ts; test-bridge-parity.ts
// enforces that.

import type {
  BackupContentLike,
  BackupInfoLike,
  DraftInfoLike,
  FileStateLike,
  ImageDataLike,
  OpenResultLike,
  RecentEntryLike,
  UpdateInfoLike,
  WorkspaceEntry,
} from './bridge.types'

export type {
  BackupContentLike,
  BackupInfoLike,
  DraftInfoLike,
  FileStateLike,
  ImageDataLike,
  OpenResultLike,
  RecentEntryLike,
  UpdateInfoLike,
} from './bridge.types'

interface BridgeHost {
  __bridgeCall(requestId: string, method: string, argsJson: string): void
  __bridgeReady?(): void
}

declare global {
  interface Window {
    __bridge: BridgeHost
    __bridgeResolve?: (requestId: string, json: string) => void
    __bridgeReject?: (requestId: string, message: string) => void
    __bridgeEmit?: (name: string, payloadJson: string) => void
    __bridgeReset?: () => void
  }
}

interface PendingCall {
  resolve: (value: unknown) => void
  reject: (reason: unknown) => void
}

const pending = new Map<string, PendingCall>()
const listeners = new Map<string, Set<(...data: any[]) => void>>()
let requestSeq = 0

function nextRequestId(): string {
  requestSeq += 1
  return `b${requestSeq.toString(36)}-${Date.now().toString(36)}`
}

// Wrap the void Kotlin call into a Promise settled by __bridgeResolve /
// __bridgeReject. The requestId is generated here, so concurrent calls never
// collide and a late reply after a reset is simply ignored.
function bridgeCall<T>(method: string, args: unknown[]): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const requestId = nextRequestId()
    pending.set(requestId, {
      resolve: resolve as (value: unknown) => void,
      reject,
    })
    try {
      window.__bridge.__bridgeCall(requestId, method, JSON.stringify(args))
    } catch (e) {
      // A synchronous refusal must still settle the Promise; leaving it pending
      // is exactly the "opening… forever" hang the reset path guards against.
      pending.delete(requestId)
      reject(e instanceof Error ? e : new Error(String(e)))
    }
  })
}

// Kotlin calls window.__bridgeReset() when the Activity/WebView is destroyed.
// Every in-flight Promise MUST settle or the UI hangs forever on its await.
// The message contains `cancelled` so App.vue's existing /cancelled/i handling
// (openFileDialog) treats the teardown as a normal user cancellation.
function rejectAllPending(): void {
  const error = new Error('bridge-reset: cancelled')
  for (const call of pending.values()) call.reject(error)
  pending.clear()
}

if (typeof window !== 'undefined') {
  window.__bridgeResolve = (requestId: string, json: string): void => {
    const call = pending.get(requestId)
    if (!call) return
    pending.delete(requestId)
    try {
      call.resolve(json ? JSON.parse(json) : undefined)
    } catch (e) {
      call.reject(e instanceof Error ? e : new Error(String(e)))
    }
  }

  window.__bridgeReject = (requestId: string, message: string): void => {
    const call = pending.get(requestId)
    if (!call) return
    pending.delete(requestId)
    call.reject(new Error(message))
  }

  window.__bridgeEmit = (name: string, payloadJson: string): void => {
    let payload: unknown
    try {
      payload = payloadJson ? JSON.parse(payloadJson) : undefined
    } catch {
      payload = undefined
    }
    const set = listeners.get(name)
    if (!set) return
    // Iterate a copy so a handler that unsubscribes itself cannot mutate the
    // live set mid-dispatch.
    for (const callback of [...set]) {
      try {
        callback(payload)
      } catch (e) {
        console.error('[bridge] event handler failed:', name, e)
      }
    }
  }

  window.__bridgeReset = (): void => {
    rejectAllPending()
  }
}

// ---- the 31 App functions ---------------------------------------------------

export function SetWorkspaceDocuments(path: string, digest: string, paths: string[]): Promise<void> {
  return bridgeCall<void>('SetWorkspaceDocuments', [path, digest, paths])
}

export function PickWorkspace(): Promise<string> {
  return bridgeCall<string>('PickWorkspace', [])
}

export function ReadWorkspaceText(root: string, path: string): Promise<string> {
  return bridgeCall<string>('ReadWorkspaceText', [root, path])
}

export function ListWorkspace(root: string, directory: string): Promise<WorkspaceEntry[]> {
  return bridgeCall<WorkspaceEntry[]>('ListWorkspace', [root, directory])
}

export function OpenFile(): Promise<OpenResultLike> {
  return bridgeCall<OpenResultLike>('OpenFile', [])
}

export function SaveFile(path: string, content: string, encoding: string, newline: string, expected: string): Promise<string> {
  return bridgeCall<string>('SaveFile', [path, content, encoding, newline, expected])
}

export function PickSavePath(defaultName: string): Promise<string> {
  return bridgeCall<string>('PickSavePath', [defaultName])
}

export function LoadImageForSrc(src: string, filePath: string, imageRoot: string): Promise<ImageDataLike> {
  return bridgeCall<ImageDataLike>('LoadImageForSrc', [src, filePath, imageRoot])
}

export function ReadFileAt(path: string): Promise<OpenResultLike> {
  return bridgeCall<OpenResultLike>('ReadFileAt', [path])
}

export function GetRecents(): Promise<RecentEntryLike[]> {
  return bridgeCall<RecentEntryLike[]>('GetRecents', [])
}

export function GetStartupFile(): Promise<string> {
  return bridgeCall<string>('GetStartupFile', [])
}

export function RemoveRecent(id: string): Promise<void> {
  return bridgeCall<void>('RemoveRecent', [id])
}

export function SetDirty(dirty: boolean): Promise<void> {
  return bridgeCall<void>('SetDirty', [dirty])
}

export function SetTitle(title: string): Promise<void> {
  return bridgeCall<void>('SetTitle', [title])
}

export function ConfirmExit(): Promise<void> {
  return bridgeCall<void>('ConfirmExit', [])
}

export function CheckForUpdate(): Promise<UpdateInfoLike> {
  return bridgeCall<UpdateInfoLike>('CheckForUpdate', [])
}

export function SaveDraft(key: string, content: string): Promise<void> {
  return bridgeCall<void>('SaveDraft', [key, content])
}

export function LoadDraft(key: string): Promise<string> {
  return bridgeCall<string>('LoadDraft', [key])
}

export function ListDrafts(): Promise<DraftInfoLike[]> {
  return bridgeCall<DraftInfoLike[]>('ListDrafts', [])
}

export function ClearDraft(key: string): Promise<void> {
  return bridgeCall<void>('ClearDraft', [key])
}

export function ClearRecents(): Promise<void> {
  return bridgeCall<void>('ClearRecents', [])
}

export function GetFileState(path: string): Promise<FileStateLike> {
  return bridgeCall<FileStateLike>('GetFileState', [path])
}

export function CreateBackup(path: string): Promise<void> {
  return bridgeCall<void>('CreateBackup', [path])
}

export function ListBackups(path: string): Promise<BackupInfoLike[]> {
  return bridgeCall<BackupInfoLike[]>('ListBackups', [path])
}

export function LoadBackup(path: string, id: string): Promise<BackupContentLike> {
  return bridgeCall<BackupContentLike>('LoadBackup', [path, id])
}

export function SetImmersive(enabled: boolean, keepAwake: boolean): Promise<void> {
  return bridgeCall<void>('SetImmersive', [enabled, keepAwake])
}

export function SaveImageAs(
  src: string,
  filePath: string,
  imageRoot: string,
  defaultName: string,
): Promise<string> {
  return bridgeCall<string>('SaveImageAs', [src, filePath, imageRoot, defaultName])
}

export function RevealImage(src: string, filePath: string, imageRoot: string): Promise<void> {
  return bridgeCall<void>('RevealImage', [src, filePath, imageRoot])
}

export async function SaveZipExport(defaultName: string, blob: Blob, sourcePath: string, encode: (b: Blob)=>Promise<string>): Promise<string> {
  // Encode one slice at a time. Multiples of three avoid intermediate padding.
  const size = 768 * 1024
  const id = nextRequestId()
  const total = Math.ceil(blob.size / size)
  if (!total) throw Error('ZIP 数据无效')
  try {
    for (let index=0; ; index++) {
      const part = await encode(blob.slice(index*size, (index+1)*size))
      const args = [defaultName, part, sourcePath]
      const result = await bridgeCall<string>('SaveZipExport', total===1 ? args : [...args,id,index,total])
      if (index===total-1) return result
      if (result !== 'next') throw Error('ZIP 分块写入失败')
    }
  } catch (error) {
    if (total>1) void bridgeCall('SaveZipExport', ['', '', '', id]).catch(() => {})
    throw error
  }
}

export function SaveHtmlExport(defaultName: string, html: string, sourcePath: string): Promise<string> {
  return bridgeCall<string>('SaveHtmlExport', [defaultName, html, sourcePath])
}

export function SavePdfExport(defaultName: string, html: string, sourcePath: string): Promise<string> {
  return bridgeCall<string>('SavePdfExport', [defaultName, html, sourcePath])
}

// ---- the 2 runtime symbols + the ready handshake ----------------------------

export function EventsOn(eventName: string, callback: (...data: any[]) => void): () => void {
  let set = listeners.get(eventName)
  if (!set) {
    set = new Set()
    listeners.set(eventName, set)
  }
  set.add(callback)
  return (): void => {
    const current = listeners.get(eventName)
    if (!current) return
    current.delete(callback)
    if (current.size === 0) listeners.delete(eventName)
  }
}

export function BrowserOpenURL(url: string): void {
  // Fire-and-forget to match the Wails runtime's `void` signature; an unhandled
  // rejection must never leak from a link click.
  bridgeCall<void>('BrowserOpenURL', [url]).catch(() => {})
}

export function notifyBridgeReady(): void {
  if (typeof window === 'undefined') return
  try {
    window.__bridge?.__bridgeReady?.()
  } catch (e) {
    console.error('[bridge] ready signal failed:', e)
  }
}
