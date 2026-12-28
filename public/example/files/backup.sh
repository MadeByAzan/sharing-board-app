#!/bin/sh
set -e
stamp=$(date +%Y-%m-%d)
mkdir -p backups
tar -czf "backups/site-$stamp.tar.gz" site
echo "Saved backups/site-$stamp.tar.gz"
