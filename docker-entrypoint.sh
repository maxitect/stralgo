#!/bin/sh
case "$1" in
  serve | job | schedule) exec node /app/dist/index.js "$@" ;;
esac
exec "$@"
