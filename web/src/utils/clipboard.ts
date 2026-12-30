/**
 * 复制文本到剪贴板。
 *
 * 面板通过 HTTP 访问时（非 localhost / 非 HTTPS）浏览器不提供
 * navigator.clipboard，直接调用会抛错导致复制按钮无反应；此时回退到
 * 临时 textarea + document.execCommand('copy')。
 */
export async function copyToClipboard(text: string): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text)
      return
    }
    catch {
      // 权限被拒或处于受限 iframe 时继续走兼容方案
    }
  }

  if (typeof document === 'undefined')
    throw new Error('当前环境不支持复制')

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', '')
  textarea.style.position = 'fixed'
  textarea.style.top = '0'
  textarea.style.left = '-9999px'
  textarea.style.opacity = '0'
  textarea.style.pointerEvents = 'none'
  document.body.appendChild(textarea)

  const selection = document.getSelection()
  const previousRange = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null

  let copied = false
  try {
    textarea.focus()
    textarea.select()
    textarea.setSelectionRange(0, textarea.value.length)
    copied = document.execCommand('copy')
  }
  finally {
    document.body.removeChild(textarea)
    if (selection) {
      selection.removeAllRanges()
      if (previousRange)
        selection.addRange(previousRange)
    }
  }

  if (!copied)
    throw new Error('复制失败，请手动选中复制')
}
