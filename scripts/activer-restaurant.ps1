# Active un restaurant en production locale (Docker).
# Usage : .\scripts\activer-restaurant.ps1 -Email proprietaire@exemple.com -Slug chez-marie
#
# Actions (dans la base PostgreSQL du conteneur) :
# - donne le rôle plateforme "platform_admin" à l'utilisateur (email),
# - passe le restaurant au statut "active" (valeur de l'enum restaurant_status, migration 001).

param(
  [Parameter(Mandatory = $true)][string]$Email,
  [Parameter(Mandatory = $true)][string]$Slug
)

$PostgresUser = if ($env:POSTGRES_USER) { $env:POSTGRES_USER } else { "kp_owner" }
$PostgresDb = if ($env:POSTGRES_DB) { $env:POSTGRES_DB } else { "kitchenpulse" }

# Lit POSTGRES_USER/POSTGRES_DB depuis .env si présents (sans afficher de secrets).
if (Test-Path ".env") {
  Get-Content ".env" | ForEach-Object {
    if ($_ -match '^POSTGRES_USER=(.*)$') { $PostgresUser = $Matches[1] }
    if ($_ -match '^POSTGRES_DB=(.*)$') { $PostgresDb = $Matches[1] }
  }
}

Write-Host "Activation du restaurant '$Slug' pour l'utilisateur '$Email'..."
Write-Host "Base : $PostgresDb (utilisateur $PostgresUser)"

$sql = @'
\set ON_ERROR_STOP on
SELECT id, email, platform_role FROM users WHERE lower(email) = lower(:'email');
UPDATE users SET platform_role = 'platform_admin', updated_at = now() WHERE lower(email) = lower(:'email');
SELECT id, slug, name, status FROM restaurants WHERE slug = :'slug';
UPDATE restaurants SET status = 'active', updated_at = now() WHERE slug = :'slug';
SELECT email, platform_role FROM users WHERE lower(email) = lower(:'email');
SELECT slug, name, status FROM restaurants WHERE slug = :'slug';
'@

$sql | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U $PostgresUser -d $PostgresDb -v "email=$Email" -v "slug=$Slug"
if ($LASTEXITCODE -ne 0) {
  Write-Host "Échec de l'activation."
  exit 1
}

Write-Host ""
Write-Host "Terminé. Vérifiez que platform_role=platform_admin et status=active."
Write-Host "Si le restaurant n'apparaît pas encore, reconnectez-vous dans l'application."
