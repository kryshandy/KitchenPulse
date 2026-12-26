# Installation de KitchenPulse (nœud restaurant)

Ce guide explique comment installer KitchenPulse sur un ordinateur du restaurant. Il est écrit pour une personne qui n'est pas développeuse.

## Ce que fait KitchenPulse

KitchenPulse fonctionne **sur place**, sur le réseau Wi-Fi du restaurant. Les clients commandent depuis leur téléphone, la cuisine reçoit les commandes, la caisse encaisse. Internet n'est pas nécessaire pour le service quotidien.

L'installation démarre tout le système avec une seule commande :

```bash
docker compose up -d --build
```

## 1. Matériel recommandé

### Pour commencer (simple)
- L'ordinateur déjà présent au restaurant (Windows, macOS ou Linux), branché en permanence.
- Un disque SSD (beaucoup plus fiable et rapide qu'un disque dur classique).
- Au moins 8 Go de mémoire vive (RAM) et 20 Go d'espace disque libre.

### Pour une installation plus stable
- Un mini-PC avec SSD (faible consommation, silencieux, peut rester allumé toute la journée).
- Le même mini-PC peut servir de caisse.

### Indispensable : onduleur
Mettez sur onduleur (batterie de secours) :
- **le serveur** (l'ordinateur qui fait tourner KitchenPulse) ;
- **le routeur Wi-Fi** du restaurant.

Sans onduleur, une coupure de courant coupe le service et peut abîmer la base de données. L'onduleur laisse le temps au système de continuer pendant une courte coupure.

## 2. Réseau Wi-Fi et adresse du serveur

1. Connectez le serveur au réseau du restaurant (câble Ethernet recommandé, Wi-Fi possible).
2. Dans le routeur, donnez une **adresse IP fixe** (réservation DHCP) à ce serveur. Exemple : `192.168.1.50`.
3. Notez cette adresse : c'est l'**adresse du serveur**. Tous les téléphones et écrans du restaurant l'utiliseront.

Exemple d'adresse complète : `http://192.168.1.50:3002`

> Important : sans adresse IP fixe, le routeur peut changer l'adresse du serveur après un redémarrage et les QR codes ne fonctionneront plus.

## 3. Installer Docker

Docker est le programme qui fait tourner KitchenPulse.

- **Windows** : installez [Docker Desktop](https://www.docker.com/products/docker-desktop/) puis redémarrez l'ordinateur. Lancez Docker Desktop avant d'utiliser KitchenPulse.
- **Linux (Ubuntu/Debian)** : installez Docker Engine et le plugin Docker Compose (documentation officielle Docker).
- **macOS** : installez Docker Desktop.

Vérifiez l'installation dans un terminal :

```bash
docker --version
docker compose version
```

## 4. Préparer la configuration

1. Ouvrez le dossier du projet KitchenPulse.
2. Copiez le fichier `.env.example` en un nouveau fichier nommé `.env`.
   - Windows PowerShell :
     ```powershell
     Copy-Item .env.example .env
     ```
   - Linux/macOS :
     ```bash
     cp .env.example .env
     ```
3. Ouvrez `.env` avec un éditeur de texte (Bloc-notes par exemple) et remplacez les valeurs `CHANGER_...`.

### Variables à renseigner

| Variable | Quoi mettre |
|---|---|
| `POSTGRES_PASSWORD` | Un long mot de passe aléatoire pour la base de données (propriétaire). |
| `APP_DB_PASSWORD` | Un autre long mot de passe aléatoire pour le compte applicatif. Différent du premier. |
| `JWT_ACCESS_SECRET` | Une longue valeur aléatoire (32 caractères minimum). |
| `APP_PORT` | Le port du service (par défaut `3002`). |
| `COOKIE_SECURE` | Laisser `false` en HTTP local. Mettre `true` seulement derrière HTTPS. |
| `TRUST_PROXY` | Laisser `0` en réseau local direct. |

Pour générer une valeur aléatoire avec PowerShell :

```powershell
[Convert]::ToBase64String((1..48 | ForEach-Object { Get-Random -Maximum 256 }) -as [byte[]])
```

> Ne partagez jamais le fichier `.env`. Il contient des secrets.

## 5. Démarrer KitchenPulse

Dans le dossier du projet :

```bash
docker compose up -d --build
```

La première fois, Docker télécharge les composants nécessaires (cela peut prendre quelques minutes). Les démarrages suivants sont plus rapides.

Vérifier que tout fonctionne :

```bash
docker compose ps
docker compose logs -f app
```

Le service est prêt quand l'API répond sur `/health`. Ouvrez dans un navigateur :

```
http://ADRESSE_DU_SERVEUR:3002/health
```

Exemple : `http://192.168.1.50:3002/health`

La page doit afficher un état `ok`.

## 6. Créer le premier compte propriétaire et le premier restaurant

Les migrations de base de données sont appliquées automatiquement au démarrage (avant l'API). Aucune donnée de démonstration n'est créée en production.

Créez le premier compte propriétaire et le premier restaurant avec la commande fournie (aucun mot de passe par défaut dans le dépôt) :

- Windows PowerShell :
  ```powershell
  .\scripts\premier-compte.ps1
  ```
- Linux/macOS :
  ```bash
  chmod +x ./scripts/premier-compte.sh
  ./scripts/premier-compte.sh
  ```

La commande vous demande le prénom, nom, email, mot de passe, nom du restaurant et slug. Elle crée le compte, se connecte, puis crée le restaurant.

### Activer le restaurant (production locale)

Le restaurant est créé en brouillon. Pour l'activer en local (sans interface d'administration plateforme), utilisez le script fourni. Il met `users.platform_role` à `platform_admin` pour l'email donné, puis passe le restaurant au statut `active` (valeur exacte de l'enum `restaurant_status`, migration `001_identity.sql`) :

- Windows PowerShell :
  ```powershell
  .\scripts\activer-restaurant.ps1 -Email proprietaire@exemple.com -Slug mon-restaurant
  ```
- Linux/macOS :
  ```bash
  chmod +x ./scripts/activer-restaurant.sh
  ./scripts/activer-restaurant.sh proprietaire@exemple.com mon-restaurant
  ```

Ensuite, reconnectez-vous dans l'application. Le propriétaire peut configurer la carte, les tables et le personnel.

## 7. Imprimer les QR codes

1. Connectez-vous avec un compte propriétaire/gérant.
2. Ouvrez la page **Gestion des tables** du restaurant.
3. Dans le champ **« Adresse du serveur »**, saisissez l'adresse locale du serveur, par exemple :
   ```
   http://192.168.1.50:3002
   ```
   N'utilisez pas `localhost` : un téléphone client ne peut pas atteindre `localhost` de votre ordinateur.
4. Créez les tables, puis imprimez les QR codes.

Les QR codes contiennent l'adresse du serveur et le jeton de table. Si l'adresse IP du serveur change, les QR codes doivent être réimprimés.

## 8. Sauvegardes

Une sauvegarde automatique de la base de données est lancée **chaque nuit à 02:00 (heure du Cameroun, UTC+1, sans changement d'heure)**.

- Dossier : `./sauvegardes/` (à côté du projet)
- Format : `kitchenpulse_AAAA-MM-JJ_HH-MM-SS.dump` (format PostgreSQL personnalisé, compressé)
- Conservation : 14 jours (les sauvegardes plus anciennes sont supprimées automatiquement)

Vérifier les sauvegardes :

```bash
docker compose logs backup
```

### Copier les sauvegardes sur un second disque (recommandé)

Les sauvegardes locales protègent contre une erreur logicielle, pas contre une panne du disque. Copiez régulièrement `./sauvegardes/` sur un second disque ou une clé USB.

Exemple Windows PowerShell (copie vers une clé USB `E:`) :

```powershell
Copy-Item -Path .\sauvegardes\* -Destination E:\KitchenPulse-sauvegardes\ -Recurse -Force
```

Exemple Linux :

```bash
cp -r ./sauvegardes /media/usb/KitchenPulse-sauvegardes
```

Idéalement, automatisez cette copie (Planificateur de tâches Windows / cron Linux) après 02:15.

## 9. Restauration d'une sauvegarde

La restauration se fait sur une base **existante** où les migrations ont déjà été appliquées (le rôle `kp_app` et les tables existent). Le script arrête l'application, restaure avec `pg_restore --clean --if-exists --no-owner`, puis vous redémarrez l'application.

### Cas A — Même serveur (base déjà initialisée)

1. Arrêtez l'application :
   ```bash
   docker compose stop app
   ```
2. Restaurez la sauvegarde :
   - Linux/macOS :
     ```bash
     chmod +x ./scripts/restaurer.sh
     ./scripts/restaurer.sh sauvegardes/kitchenpulse_AAAA-MM-JJ_HH-MM-SS.dump
     ```
   - Windows PowerShell :
     ```powershell
     docker compose stop app
     Get-Content .\sauvegardes\kitchenpulse_AAAA-MM-JJ_HH-MM-SS.dump -Raw -AsByteStream | docker compose exec -T db pg_restore --clean --if-exists --no-owner -U kp_owner -d kitchenpulse
     docker compose start app
     ```
3. Redémarrez l'application :
   ```bash
   docker compose start app
   ```

### Cas B — Nouvel ordinateur (restauration complète)

1. Installez Docker et copiez le dossier du projet sur le nouvel ordinateur.
2. Copiez votre fichier `.env` (ou recréez-le à partir de `.env.example` avec les mêmes secrets).
3. Copiez le dossier `./sauvegardes/` (ou le fichier `.dump` à restaurer).
4. Démarrez la pile :
   ```bash
   docker compose up -d --build
   ```
5. Attendez que l'application soit prête (migrations appliquées) :
   ```bash
   docker compose ps
   docker compose logs -f app
   ```
   Vérifiez `http://ADRESSE_DU_SERVEUR:3002/health`.
6. Restaurez la sauvegarde (voir Cas A, étape 2).
7. Redémarrez l'application :
   ```bash
   docker compose start app
   ```

> Important : ne supprimez pas le volume de base si vous voulez conserver le rôle `kp_app` créé par les migrations. La restauration `--clean --if-exists` réinitialise les objets de la base avant rechargement.

## 10. Mise à jour

1. Faites une sauvegarde manuelle avant la mise à jour :
   ```bash
   docker compose exec backup /bin/sh -c 'cp /usr/local/bin/backup.sh /tmp/backup.sh && sed -i "s/\r$//" /tmp/backup.sh && chmod +x /tmp/backup.sh && /tmp/backup.sh'
   ```
   (ou attendez la sauvegarde automatique et vérifiez qu'elle existe.)
2. Récupérez la nouvelle version du projet (dossier fourni / dépôt Git).
3. Reconstruisez et redémarrez :
   ```bash
   docker compose up -d --build
   ```
4. Vérifiez :
   ```bash
   docker compose ps
   docker compose logs --tail=100 app
   ```

Les migrations de base de données s'appliquent automatiquement au démarrage.

## 11. Dépannage

### Le Wi-Fi est coupé
- KitchenPulse fonctionne sur le réseau local : il n'a pas besoin d'Internet.
- Vérifiez le routeur Wi-Fi et l'onduleur du routeur.
- Vérifiez que le téléphone est connecté au Wi-Fi du restaurant (pas aux données mobiles).
- Vérifiez l'adresse du serveur : `http://ADRESSE_DU_SERVEUR:3002`.

### Coupure de courant
- Si le serveur et le routeur sont sur onduleur, le service continue.
- Après le retour du courant, redémarrez l'ordinateur si nécessaire. Docker redémarre les services automatiquement (`restart: unless-stopped`), sauf si Docker Desktop n'est pas lancé (Windows/macOS).
- Vérifiez avec `docker compose ps`.

### Le serveur ne démarre pas
```bash
docker compose logs app
docker compose logs db
```
Causes fréquentes : variable manquante dans `.env`, port déjà utilisé, Docker Desktop non démarré.

### Disque plein
- Les sauvegardes sont conservées 14 jours puis supprimées automatiquement.
- Les photos de plats prennent de l'espace. Vérifiez l'espace disque.
- Copiez les sauvegardes sur un second disque puis nettoyez les anciennes copies.
- Vérifiez l'espace : Windows (Explorateur) / Linux (`df -h`).

### Les QR codes ne fonctionnent pas
- Vérifiez que le champ « Adresse du serveur » contient l'adresse IP locale (pas `localhost`).
- Vérifiez que le téléphone est sur le même Wi-Fi que le serveur.
- Vérifiez que le port `APP_PORT` n'est pas bloqué par le pare-feu Windows.

### Page blanche sur un téléphone en HTTP

Page blanche sur un téléphone en HTTP : la directive upgrade-insecure-requests doit être absente de l'en-tête CSP quand COOKIE_SECURE=false.

Vérifiez que `COOKIE_SECURE=false` dans `.env` en réseau local HTTP, puis redémarrez l'application (`docker compose up -d`). La directive n'est conservée que lorsque `COOKIE_SECURE=true` (HTTPS).

### Réinitialiser un mot de passe (propriétaire/gérant)
Un propriétaire ou gérant peut générer un code de réinitialisation depuis la gestion du personnel. Le code est à usage unique et expire (60 minutes par défaut).

## 12. Sécurité (réseau local)

- Les secrets (mots de passe, JWT) sont uniquement dans `.env`. Le fichier `.env` est ignoré par Git.
- PostgreSQL n'est pas exposé sur le réseau : seul le port de l'application est exposé.
- Les cookies de session sont configurés pour HTTP local (`COOKIE_SECURE=false`).
- Le service écoute en HTTP sur le réseau local : le trafic Wi-Fi local peut être observé par une personne malveillante connectée au même réseau.

### Étape suivante recommandée : HTTPS
Pour protéger les connexions, placez un reverse proxy HTTPS local (Caddy, Nginx ou Traefik) devant KitchenPulse, avec un certificat local. Après activation HTTPS :
- mettez `COOKIE_SECURE=true` dans `.env` ;
- mettez `TRUST_PROXY=1` (ou le nombre de proxys) ;
- redémarrez : `docker compose up -d`.

Cette étape nécessite une configuration réseau/DNS locale (nom local ou certificat auto-signé) et doit être testée avant mise en service.
