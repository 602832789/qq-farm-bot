#!/bin/sh
# ============================================================================
# 提交前隐私扫描 —— 拦截会把本机信息带进 Git 的内容
#
# 由 pre-commit 调用，扫描「本次即将提交的内容」（暂存区），不是工作区。
# 之所以扫暂存区：工作区里本来就有大量敏感文件（被 .git/info/exclude 挡住），
# 扫工作区会天天报警、很快被 --no-verify 绕过。
#
# 三档处置：
#   BLOCK  硬拦截，必须修掉或显式豁免才能提交
#   WARN   打印但不拦截（比如文档里合法的示例 IP）
#   SKIP   整个文件属于「本地文件」，压根不该入库 —— 提示 + 拦截
#
# 豁免方式（二选一，都要求显式写出来，不能静默）：
#   1) 提交信息里带 [allow-privacy]  —— 一次提交整体豁免
#   2) 行尾或上一行加注释 privacy-ignore —— 单行豁免
#
# 退出码：0 = 通过；1 = 拦截
# ============================================================================

set -u

RED=''; GRN=''; YEL=''; RST=''
if [ -t 2 ]; then
  RED=$(printf '\033[31m'); GRN=$(printf '\033[32m')
  YEL=$(printf '\033[33m'); RST=$(printf '\033[0m')
fi

# 整体豁免
commit_msg_file="${1:-}"
if [ -n "$commit_msg_file" ] && [ -f "$commit_msg_file" ]; then
  if grep -q '\[allow-privacy\]' "$commit_msg_file" 2>/dev/null; then
    echo "[privacy] 提交信息含 [allow-privacy]，本次跳过扫描。" >&2
    exit 0
  fi
fi

# 只扫新增/修改的行。用 -U0 拿到最小 diff，只看 '+ ' 开头的行。
# 排除二进制（--numstat 里 '-' 表示二进制）与删除的行。
staged_files=$(git diff --cached --name-only --diff-filter=ACMR 2>/dev/null || true)
[ -n "$staged_files" ] || exit 0

blocked=0
warned=0
report=""

# 判断文件是否像文本（跳过 png/jpg/zip 等）
is_text() {
  case "$1" in
    *.png|*.jpg|*.jpeg|*.gif|*.webp|*.ico|*.bmp|*.pdf|*.zip|*.gz|*.tar|*.tgz|\
    *.woff|*.woff2|*.ttf|*.eot|*.mp3|*.mp4|*.wasm|*.node|*.exe|*.dll|*.so|\
    *.dylib|*.bin|*.pak|*.spine|*.atlas|*.skel|*.lock)
      return 1 ;;
  esac
  return 0
}

# ---- 规则表 ----------------------------------------------------------------
# 格式：等级<TAB>规则名<TAB>正则<TAB>建议
# 正则在 awk/grep -E 下执行；用「路径:行号:内容」聚合后统一打印。
scan_file() {
  f="$1"
  is_text "$f" || return 0

  # 取出本文件新增的行，带上目标文件里的新行号
  added=$(git diff --cached -U0 -- "$f" 2>/dev/null \
    | awk '
        /^@@/ {
          # @@ -a,b +c,d @@  → 记录新文件起始行
          match($0, /\+[0-9]+/)
          ln = substr($0, RSTART+1, RLENGTH-1) + 0
          next
        }
        /^\+/ && !/^\+\+\+/ { printf "%d:%s\n", ln, substr($0, 2); ln++ ; next }
        /^-/  { next }
        { ln++ }
      ')
  [ -n "$added" ] || return 0

  # 单行豁免
  added=$(printf '%s\n' "$added" | grep -v 'privacy-ignore' || true)
  [ -n "$added" ] || return 0

  # 通用「这是占位符」过滤器。
  # 关键点：不写死 ASCII 尖括号内容，而是用 <[^>]{1,16}> 覆盖中英文占位符
  # （早期版本只认 <[A-Za-z_]+>，导致 `C:/Users/<你>/AppData` 被误报成真实路径）。
  PLACEHOLDER_RE='\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Z][A-Z0-9_]{2,}|<[^<>]{1,16}>|\{[a-zA-Z_][a-zA-Z0-9_]*\}|xxx+|[Xx]{3,}|your[-_]?[a-zA-Z]*|example|placeholder|占位|示例|例如|用户名|TODO|\.\.\.'

  # --- 1. 硬编码密码 / 密钥（BLOCK）---
  hits=$(printf '%s\n' "$added" | grep -E \
    '(password|passwd|pwd|secret|token|apikey|api_key|access_key|private_key)[[:space:]]*[:=][[:space:]]*["'"'"']?[A-Za-z0-9_./+@#$%^&*-]{6,}' \
    2>/dev/null | grep -viE "$PLACEHOLDER_RE" || true)
  if [ -n "$hits" ]; then
    blocked=1
    report="${report}${RED}[BLOCK] 疑似硬编码凭据${RST}  $f
$(printf '%s\n' "$hits" | head -5 | sed 's/^/         /')
"
  fi

  # --- 2. 本机绝对路径（BLOCK：会把用户名带出去）---
  hits=$(printf '%s\n' "$added" | grep -E \
    '([A-Za-z]:[\\/]+Users[\\/]+[^\\/[:space:]"'"'"'`]+|[A-Za-z]:[\\/]+Documents and Settings)' \
    2>/dev/null | grep -viE "$PLACEHOLDER_RE" || true)
  if [ -n "$hits" ]; then
    blocked=1
    report="${report}${RED}[BLOCK] 本机 Windows 用户路径${RST}  $f
$(printf '%s\n' "$hits" | head -5 | sed 's/^/         /')
"
  fi

  hits=$(printf '%s\n' "$added" | grep -E '(/home/[a-z_][a-z0-9_-]{2,}/|/Users/[a-z][a-z0-9_-]{2,}/)' \
    2>/dev/null | grep -viE "$PLACEHOLDER_RE" \
    | grep -viE '/(home|Users)/(user|username|you|your|Shared|runner|node)/|/home/(runner|node)/|/root/' || true)
  if [ -n "$hits" ]; then
    blocked=1
    report="${report}${RED}[BLOCK] 本机 Unix 用户路径${RST}  $f
$(printf '%s\n' "$hits" | head -5 | sed 's/^/         /')
"
  fi

  # --- 3. 内网 / 保留网段 IP（BLOCK）---
  # 为什么是 BLOCK 而不是 WARN：HANDOVER.md 这次泄露的主体就是内网 IP
  # （NAS 地址同时是网关、代理面板、Codex 网关），只报警等于没拦。
  # 误报抑制：教科书式示例网关（192.168.1.1 / 192.168.0.1 / 10.0.0.1 /
  # 172.16.0.1）与占位符一律放行 —— 这些出现在文档示例里是正常写法。
  hits=$(printf '%s\n' "$added" | grep -E \
    '(^|[^0-9.])(10\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}|192\.168\.[0-9]{1,3}\.[0-9]{1,3}|172\.(1[6-9]|2[0-9]|3[01])\.[0-9]{1,3}\.[0-9]{1,3})([^0-9]|$)' \
    2>/dev/null | grep -viE "$PLACEHOLDER_RE" \
    | grep -viE '192\.168\.[01]\.1([^0-9]|$)|10\.0\.0\.1([^0-9]|$)|172\.16\.0\.1([^0-9]|$)|0\.0\.0\.0|127\.0\.0\.1' || true)
  if [ -n "$hits" ]; then
    blocked=1
    report="${report}${RED}[BLOCK] 内网 IP 地址（含真实网段信息）${RST}  $f
$(printf '%s\n' "$hits" | head -5 | sed 's/^/         /')
"
  fi

  # --- 4. 开放平台真实凭据格式（BLOCK）---
  hits=$(printf '%s\n' "$added" | grep -E \
    '(openid=[A-Za-z0-9_-]{20,}|share_key=[0-9a-f]{28,}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-[A-Za-z0-9]{32,}|AKIA[0-9A-Z]{16})' \
    2>/dev/null | grep -viE "$PLACEHOLDER_RE" || true)
  if [ -n "$hits" ]; then
    blocked=1
    report="${report}${RED}[BLOCK] 真实凭据 / openid / share_key 明文${RST}  $f
$(printf '%s\n' "$hits" | head -5 | sed 's/^/         /')
"
  fi

  # --- 5. 私钥块（BLOCK）---
  if printf '%s\n' "$added" | grep -qE -- '-----BEGIN [A-Z ]*PRIVATE KEY-----'; then
    blocked=1
    report="${report}${RED}[BLOCK] 私钥内容${RST}  $f
"
  fi

  # --- 6. 手机号（WARN）---
  hits=$(printf '%s\n' "$added" | grep -E \
    '(^|[^0-9])(1[3-9][0-9]{9})([^0-9]|$)' 2>/dev/null \
    | grep -viE "$PLACEHOLDER_RE" | grep -viE '1234567890|13800138000|19999999999' || true)
  if [ -n "$hits" ]; then
    warned=1
    report="${report}${YEL}[WARN] 疑似手机号${RST}  $f
$(printf '%s\n' "$hits" | head -3 | sed 's/^/         /')
"
  fi
}

for f in $staged_files; do
  scan_file "$f"
done

# ---- 7. 文件名本身就是敏感标记（BLOCK）--------------------------------------
# 拦的是「这类文件根本不该入库」，不管内容写了什么。
# 例外：模板类文件必须入库，否则新部署者无从得知需要哪些变量。
# 放在 `.env(...)` 之前过滤，仅放行 `.env.example` / `.env.sample` / `.env.template` 三种确切命名。
sensitive_paths=$(printf '%s\n' "$staged_files" \
  | grep -viE '(^|/)\.env\.(example|sample|template)$' \
  | grep -iE \
  '(^|/)(\.env(\..*)?|id_rsa|id_ed25519|.*\.pem|.*\.p12|.*\.pfx|.*\.keystore|_askpass\.(cmd|sh|bat)|\.netrc|\.npmrc|credentials\.json|service-account.*\.json|HANDOVER\.md)$' \
  2>/dev/null || true)
if [ -n "$sensitive_paths" ]; then
  blocked=1
  report="${report}${RED}[BLOCK] 敏感文件名（这类文件不应入库）${RST}
$(printf '%s\n' "$sensitive_paths" | sed 's/^/         /')
"
fi

# ---- 输出 ------------------------------------------------------------------
if [ -n "$report" ]; then
  echo "" >&2
  echo "════════════════════════════════════════════════════════════════" >&2
  echo " 提交前隐私扫描发现问题" >&2
  echo "════════════════════════════════════════════════════════════════" >&2
  printf '%s' "$report" >&2
  echo "" >&2
  if [ "$blocked" -eq 1 ]; then
    echo "${RED}已拦截本次提交。${RST}处理方式：" >&2
    echo "  · 改成本地文件：git restore --staged <file>，并把路径写进 .git/info/exclude" >&2
    echo "  · 改成占位符：把真实值换成 <PLACEHOLDER> / \${ENV_VAR}" >&2
    echo "  · 确实要提交：行尾加注释 privacy-ignore，或提交信息带 [allow-privacy]" >&2
    echo "" >&2
    exit 1
  fi
  echo "${YEL}仅警告，不拦截（确认无误可继续）。${RST}" >&2
  echo "" >&2
fi

if [ "$warned" -eq 1 ] && [ "$blocked" -eq 0 ]; then
  exit 0
fi
exit 0
