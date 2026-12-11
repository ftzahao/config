typeset -U path PATH

path=(
    $HOME/.local/bin(N-/)
    ${BUN_INSTALL:-/nonexistent}/bin(N-/)
    ${PNPM_HOME:-/nonexistent}(N-/)
    $HOME/.dbx/bin(N-/)
    $path
)