// Pure mapping from image loading failures to user-facing hints and failure
// categories (v0.3.1).
//
// Android relative-image tokens (plan todo 13f) are kept stable; v0.3.1 adds
// explicit missing / permission / unsupported-format tokens so the preview can
// show a distinguishable in-place placeholder with a retry action. Recovery is
// a retry of LoadImageForSrc, which also lets Android's tree-grant flow run
// again after the user restores access.

export const IMAGE_TOKENS = {
  NOT_IN_TREE: 'image-not-in-tree',
  UNSUPPORTED_PROVIDER: 'image-unsupported-provider',
  TOO_LARGE: 'image-too-large',
  DENIED: 'image-denied',
  TREE_CANCELLED: 'image-tree-cancelled',
  MISSING: 'image-missing',
  PERMISSION: 'image-permission',
  UNSUPPORTED_FORMAT: 'image-unsupported-format',
  LOAD_FAILED: 'image-load-failed',
} as const

export type ImageToken = (typeof IMAGE_TOKENS)[keyof typeof IMAGE_TOKENS]

export type ImageFailureKind = 'missing' | 'permission' | 'unsupported' | 'other'

export interface ImageFailure {
  kind: ImageFailureKind
  label: string
}

/** The stable token carried by a rejection message, or null when none matches. */
export function imageTokenOf(message: unknown): ImageToken | null {
  if (typeof message !== 'string') return null
  for (const token of Object.values(IMAGE_TOKENS)) {
    if (message.includes(token)) return token
  }
  return null
}

/** Chinese status-bar hint for a rejection; '' when the message is not an image token. */
export function imageStatusHint(message: unknown): string {
  switch (imageTokenOf(message)) {
    case IMAGE_TOKENS.NOT_IN_TREE:
      return '图片不在已授权文件夹内'
    case IMAGE_TOKENS.UNSUPPORTED_PROVIDER:
      return '该来源不支持相对图片解析'
    case IMAGE_TOKENS.TOO_LARGE:
      return '图片超过 6MB，已跳过'
    case IMAGE_TOKENS.DENIED:
      return '该目录无法授权访问'
    case IMAGE_TOKENS.TREE_CANCELLED:
      return '已取消文件夹授权，图片暂不显示'
    case IMAGE_TOKENS.MISSING:
      return '图片文件缺失'
    case IMAGE_TOKENS.PERMISSION:
      return '权限不足，无法读取图片'
    case IMAGE_TOKENS.UNSUPPORTED_FORMAT:
      return '图片格式不支持'
    case IMAGE_TOKENS.LOAD_FAILED:
      return '图片加载失败'
    default:
      return ''
  }
}

/**
 * Categorize any bridge/browser image error. Known tokens win; plain OS/browser
 * messages are matched by pattern so desktop Go errors and synthetic errors in
 * tests classify consistently.
 */
export function classifyImageFailure(message: unknown): ImageFailure {
  const text = typeof message === 'string' ? message : message instanceof Error ? message.message : ''
  const token = imageTokenOf(text)
  switch (token) {
    case IMAGE_TOKENS.MISSING:
      return { kind: 'missing', label: '文件缺失' }
    case IMAGE_TOKENS.PERMISSION:
    case IMAGE_TOKENS.DENIED:
    case IMAGE_TOKENS.NOT_IN_TREE:
    case IMAGE_TOKENS.TREE_CANCELLED:
      return { kind: 'permission', label: '权限不足' }
    case IMAGE_TOKENS.UNSUPPORTED_FORMAT:
      return { kind: 'unsupported', label: '格式不支持' }
    case IMAGE_TOKENS.UNSUPPORTED_PROVIDER:
      return { kind: 'unsupported', label: '不支持的来源' }
    case IMAGE_TOKENS.TOO_LARGE:
      return { kind: 'unsupported', label: '图片过大' }
    case IMAGE_TOKENS.LOAD_FAILED:
      return { kind: 'other', label: '加载失败' }
    default:
      break
  }
  if (/(no such file|not exist|not found|enoent|cannot find)/i.test(text)) {
    return { kind: 'missing', label: '文件缺失' }
  }
  if (/(permission|denied|access is denied|eacces|eperm|security|not permitted)/i.test(text)) {
    return { kind: 'permission', label: '权限不足' }
  }
  if (/(unsupported|octet-stream|invalid image|decode|format)/i.test(text)) {
    return { kind: 'unsupported', label: '格式不支持' }
  }
  return { kind: 'other', label: '加载失败' }
}
