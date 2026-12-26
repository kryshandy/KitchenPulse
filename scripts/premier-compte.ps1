# Crée le premier compte propriétaire puis le premier restaurant via l'API locale.
# Aucun mot de passe par défaut : les valeurs sont saisies interactivement.

$BaseUrl = if ($env:BASE_URL) { $env:BASE_URL } else { "http://localhost:3002" }

$FirstName = Read-Host "Prénom"
$LastName = Read-Host "Nom"
$Email = Read-Host "Email"
$SecurePassword = Read-Host "Mot de passe (8 caractères minimum)" -AsSecureString
$Password = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecurePassword))
$RestaurantName = Read-Host "Nom du restaurant"
$RestaurantSlug = Read-Host "Slug du restaurant (minuscules, chiffres, tirets, ex: chez-marie)"
$City = Read-Host "Ville (optionnel)"

Write-Host ""
Write-Host "[1/3] Création du compte..."
$registerBody = @{
  email = $Email
  password = $Password
  firstName = $FirstName
  lastName = $LastName
} | ConvertTo-Json

try {
  $null = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/v1/auth/register" -ContentType "application/json" -Body $registerBody
  Write-Host "Compte créé."
} catch {
  Write-Host "Échec de la création du compte."
  Write-Host $_.Exception.Message
  if ($_.ErrorDetails.Message) { Write-Host $_.ErrorDetails.Message }
  exit 1
}

Write-Host "[2/3] Connexion..."
# L'API attend le champ "identifier" (email ou téléphone), pas "email".
$loginBody = @{ identifier = $Email; password = $Password } | ConvertTo-Json
try {
  $login = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/v1/auth/login" -ContentType "application/json" -Body $loginBody
  $accessToken = $login.accessToken
  if (-not $accessToken) { throw "Jeton d'accès manquant." }
  Write-Host "Connecté."
} catch {
  Write-Host "Échec de la connexion."
  Write-Host $_.Exception.Message
  if ($_.ErrorDetails.Message) { Write-Host $_.ErrorDetails.Message }
  exit 1
}

Write-Host "[3/3] Création du restaurant..."
$restaurantPayload = @{ name = $RestaurantName; slug = $RestaurantSlug }
if ($City) { $restaurantPayload.city = $City }
$restaurantBody = $restaurantPayload | ConvertTo-Json
try {
  $restaurant = Invoke-RestMethod -Method Post -Uri "$BaseUrl/api/v1/restaurants" -ContentType "application/json" -Headers @{ Authorization = "Bearer $accessToken" } -Body $restaurantBody
  Write-Host "Restaurant créé."
  $restaurant | ConvertTo-Json -Depth 6
} catch {
  Write-Host "Échec de la création du restaurant."
  Write-Host $_.Exception.Message
  if ($_.ErrorDetails.Message) { Write-Host $_.ErrorDetails.Message }
  exit 1
}

Write-Host ""
Write-Host "Prochaine étape : connectez-vous dans l'application, puis activez le restaurant avec scripts/activer-restaurant.ps1 (ou .sh) si nécessaire."
