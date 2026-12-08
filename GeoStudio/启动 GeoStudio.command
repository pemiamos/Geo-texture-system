#!/bin/bash
cd "$(dirname "$0")/geo-texture-app" || exit 1
exec npm run dev
