# ============================================================
# 路径
# ============================================================
source "$HOME/.config/zsh/path.zsh"

# ============================================================
# 历史记录
# ============================================================
HISTFILE="$HOME/.local/share/zsh/history"
[[ -d ${HISTFILE:h} ]] || mkdir -p ${HISTFILE:h}
HISTSIZE=50000
SAVEHIST=50000
setopt HIST_EXPIRE_DUPS_FIRST HIST_IGNORE_ALL_DUPS HIST_IGNORE_SPACE \
       HIST_VERIFY SHARE_HISTORY HIST_REDUCE_BLANKS

# ============================================================
# Shell 行为
# ============================================================
setopt AUTO_CD AUTO_PUSHD PUSHD_IGNORE_DUPS PUSHD_SILENT \
       INTERACTIVE_COMMENTS

# ============================================================
# 补全（缓存重建，避免每次全量扫描）
# ============================================================
fpath+=("$HOME/.local/share/zsh/site-functions")
typeset -U fpath

ZSH_COMPDUMP="${ZDOTDIR:-$HOME}/.zcompdump"

autoload -Uz compinit
if [[ -f $ZSH_COMPDUMP && -z $ZSH_COMPDUMP(#qN.mh+24) ]]; then
  # 文件存在 && mtime < 24h（新鲜）→ 快速加载
  compinit -C -d "$ZSH_COMPDUMP"
else
  # 文件缺失 / 过旧 → 完整扫描，重建
  compinit -d "$ZSH_COMPDUMP"
fi

# ============================================================
# zinit
# ============================================================
source /opt/homebrew/opt/zinit/zinit.zsh

# 语法高亮：用 atinit 在首行提示符前就绪
# 注意：这里用 zicdreplay 而非 zicompinit，因为 compinit 已在上方手动跑过，
#       避免重复执行导致启动变慢
zinit ice wait lucid atinit'zicdreplay'
zinit light zdharma-continuum/fast-syntax-highlighting

# 自动建议：atload 立即启用
zinit ice wait lucid atload'_zsh_autosuggest_start'
zinit light zsh-users/zsh-autosuggestions

# ============================================================
# 外部工具（带存在性检查，避免报错）
# ============================================================
(( $+commands[mise] ))     && eval "$(mise activate zsh)"
(( $+commands[starship] )) && eval "$(starship init zsh)"

# ============================================================
# 其它行为
# ============================================================
