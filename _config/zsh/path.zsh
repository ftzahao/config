typeset -U path PATH
path=(
  $HOME/.local/bin(N-/)
  ${BUN_INSTALL:+$BUN_INSTALL/bin}(N-/)
  ${PNPM_HOME:+$PNPM_HOME/bin}(N-/)
  $HOME/.dbx/bin(N-/)
  $path
)