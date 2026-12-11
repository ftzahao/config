set -a
source $HOME/.config/zsh/.env
set +a

export PNPM_HOME=${PNPM_HOME:-$HOME/.local/share/pnpm}
export BUN_INSTALL=${BUN_INSTALL:-$HOME/.local/share/bun}