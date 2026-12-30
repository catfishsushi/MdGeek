exec 3<&-
if [[ -r ~/.bashrc ]]; then
    source ~/.bashrc
fi

# Keep any cd alias or function the user's startup file defines.
if [[ $(type -t cd) == builtin ]]; then
    function cd {
        if (( $# != 1 )) || [[ -z $1 || $1 == -* ]]; then
            builtin cd "$@"
            return
        fi
        if builtin cd "$1" 2>/dev/null; then
            return
        fi

        local resolved
        if resolved=$(
            remaining=$1
            if [[ $remaining == /* ]]; then
                builtin cd / || exit 1
            fi
            unset GLOBIGNORE
            set +f
            shopt -s dotglob nullglob
            while [[ -n $remaining ]]; do
                component=${remaining%%/*}
                if [[ $remaining == */* ]]; then
                    remaining=${remaining#*/}
                else
                    remaining=
                fi
                [[ -n $component ]] || continue
                if [[ -d ./$component ]]; then
                    builtin cd -- "./$component" || exit 1
                    continue
                fi
                match=
                for entry in ./*; do
                    name=${entry#./}
                    if [[ -d $entry && ${name,,} == "${component,,}" ]]; then
                        # There is no safe choice when two directories match.
                        [[ -z $match ]] || exit 1
                        match=$entry
                    fi
                done
                [[ -n $match ]] && builtin cd -- "$match" || exit 1
            done
            # Keep trailing newlines in directory names through command substitution.
            printf '%s.' "$PWD"
        ); then
            builtin cd -- "${resolved%.}"
        else
            builtin cd "$1"
        fi
    }
fi

# Give MdGeek the thread ID through xterm's title event. Keep custom launchers intact.
if [[ $(type -t codex) == file ]]; then
    function codex {
        command codex -c 'tui.terminal_title=["thread-id"]' "$@"
    }
fi
