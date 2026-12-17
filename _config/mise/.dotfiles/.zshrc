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
# 补全
# ============================================================
fpath+=("$HOME/.local/share/zsh/site-functions")
typeset -U fpath

ZSH_COMPDUMP="${ZDOTDIR:-$HOME}/.zcompdump"
autoload -Uz compinit
if [[ -f $ZSH_COMPDUMP && -z $ZSH_COMPDUMP(#qN.mh+24) ]]; then
  compinit -C -d "$ZSH_COMPDUMP"
else
  compinit -d "$ZSH_COMPDUMP"
fi

# ============================================================
# zinit
# ============================================================
source /opt/homebrew/opt/zinit/zinit.zsh

autoload -Uz _zinit
(( ${+_comps} )) && _comps[zinit]=_zinit

zinit wait lucid for \
  atinit"zicdreplay" \
    zdharma-continuum/fast-syntax-highlighting \
  atload"_zsh_autosuggest_start" \
    zsh-users/zsh-autosuggestions

# ============================================================
# 外部工具
# ============================================================
(( $+commands[mise] ))     && eval "$(mise activate zsh)"
(( $+commands[starship] )) && eval "$(starship init zsh)"

# ============================================================
# 其它行为
# ============================================================
