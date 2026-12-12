# Baut den aktuellen Stand und deployt ihn auf TEST (tischcurling.test.geisi.at).
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
gcloud run deploy tischcurling-test --source . --project tischcurling-geisi --region europe-west1 --update-env-vars LEADERBOARD_COLLECTION=leaderboard-test --quiet
