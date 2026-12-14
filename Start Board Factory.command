#!/bin/zsh
cd "${0:A:h}"
node --env-file-if-exists=.env scripts/lab/launch.mjs
