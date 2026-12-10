#!/bin/sh
# Apply pending migrations, then start the API.
set -e

echo "applying database migrations…"
npx prisma migrate deploy

echo "starting loyalty-api…"
exec node dist/main.js
