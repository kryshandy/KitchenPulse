# Design System — UI 2026

## CSS Tokens

### Couleurs

| Token | Valeur (clair) | Valeur (sombre) | Usage |
|-------|----------------|-----------------|-------|
| `--bg` | `#F4F5F3` | `#141210` | Fond général |
| `--bg-elevated` | `#FFFFFF` | `#1D1917` | Cartes, en-têtes |
| `--bg-muted` | `#E9EBE5` | `#25211F` | Fond secondaire, désactivé |
| `--text` | `#1B1F24` | `#F5F1EC` | Texte principal |
| `--text-muted` | `#6B706E` | `#A9A39D` | Texte secondaire |
| `--border` | `#D5D9D1` | `#3A332E` | Bordures |
| `--accent` | `#F5A623` | `#F5A623` | Action principale (ambre) |
| `--accent-strong` | `#D98A12` | `#F4C26B` | Ombre accent, hover |
| `--accent-soft` | `rgba(245, 166, 35, 0.14)` | `rgba(245, 166, 35, 0.2)` | Fond subtil, indicateurs |
| `--danger` | `#D9432F` | `#E05A45` | Erreurs, risques |
| `--danger-soft` | `rgba(217, 67, 47, 0.12)` | `rgba(224, 90, 69, 0.18)` | Fond danger |
| `--success` | `#2F7D4F` | `#5EA97A` | Succès, disponibilité |
| `--success-soft` | `rgba(47, 125, 79, 0.12)` | `rgba(94, 169, 122, 0.18)` | Fond succès |
| `--focus` | `#F5A623` | `#F5A623` | Outline focus-visible |
| `--shadow` | `0 8px 24px rgba(27, 31, 36, 0.06)` | `0 10px 28px rgba(0, 0, 0, 0.35)` | Ombre portée principale |
| `--shadow-sm` | `0 4px 12px rgba(27, 31, 36, 0.04)` | `0 6px 16px rgba(0, 0, 0, 0.3)` | Ombre portée secondaire |

**Couleurs de statut** (toujours avec icône et libellé) :

| Statut | Couleur | ICône |
|--------|---------|-------|
| reçue | ardoise (gris foncé) | ⏳ |
| en préparation | ambre `#F5A623` | 🍳 |
| prête | basilic `#2F7D4F` | ✅ |
| en retard | tomate `#D9432F` | ⚠️ |

### Échelle d'espacement

Tous les espacements sont des multiples de 4 px (4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 96).

### Rayons

| Token | Valeur |
|-------|--------|
| `--radius` | `16px` |
| `--radius-sm` | `12px` |

### Ombres en deux couches

- `--shadow` : ombre portée principale sur les cartes et en-têtes
- `--shadow-sm` : ombre légère sur les champs de formulaire, les boutons hover

### Échelle typographique fluide

On utilise `clamp()` pour des tailles qui s'adaptent de la mobile au desktop :

```css
--font-size-xs: clamp(0.75rem, 0.5rem + 0.5vw, 0.875rem);
--font-size-sm: clamp(0.875rem, 0.6rem + 0.7vw, 1rem);
--font-size-md: clamp(1rem, 0.8rem + 0.6vw, 1.25rem);
--font-size-lg: clamp(1.25rem, 1rem + 0.5vw, 1.5rem);
--font-size-xl: clamp(1.5rem, 1.5vw, 2rem);
--font-size-2xl: clamp(2rem, 2.5vw, 3rem);
--font-size-3xl: clamp(3rem, 4vw, 4rem);
```

**Family de polices** :
- Titres : `Bricolage Grotesque Variable` (sous-ensemble latin)
- Texte : `Figtree Variable` (sous-ensemble latin)
- `font-display: swap` pour éviter le blocage au chargement

**Durées d'animation** :

| Token | Durée |
|-------|-------|
| `--transition-fast` | `120ms` |
| `--transition-base` | `200ms` |
| `--transition-slow` | `320ms` |

**Courbes d'accélération nommées** :

```css
--ease-base: ease;
--ease-in: cubic-bezier(0.4, 0, 1, 1);
--ease-out: cubic-bezier(0, 0, 0.2, 1);
--ease-in-out: cubic-bezier(0.4, 0, 0.2, 1);
--ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1);
```

## Composants

### Button

| Variante | Background | Border | Color | Disabled |
|----------|-----------|--------|-------|----------|
| `btn-primary` | `--accent` | transparent | `#2E240A` | `opacity: 0.65` |
| `btn-secondary` | transparent | `1px solid var(--border)` | `var(--text)` | `opacity: 0.65` |
| `btn-discret` | transparent | transparent | `var(--text-muted)` | `opacity: 0.65` |
| `btn-danger` | `--danger-soft` | `rgba(var(--danger), 0.25)` | `var(--danger)` | `opacity: 0.65` |
| `loading` | `--accent-soft` | `rgba(var(--accent), 0.2)` | `#FFFFFF` | `pointer-events: none` |

**États** :
- `:hover:not(:disabled)` : `transform: translateY(-1px)`, background `var(--accent-strong)` pour primary
- `:focus-visible` : `outline: 3px solid var(--focus)`, `outline-offset: 2px`
- `:disabled` : `cursor: not-allowed`, `opacity: 0.65`

### Chip

- Fond transparent, bordure `var(--border)`, rayon `9999px`
- Police `var(--font-heading)`, poids 600, taille `0.8rem`
- Padding `0.2rem 0.55rem`, gap `0.35rem`
- Hover : background `var(--bg-muted)`, color `var(--text)`

### Card

- Fond `var(--bg-elevated)`, bordure `1px solid var(--border)`, rayon `var(--radius)`
- Ombre `var(--shadow-sm)`
- Padding intérieur cohérent selon le contexte

### Segmented tabs (indicateur glissant)

- Boutons avec `flex: 1`, padding horizontal `0.5rem 0.75rem`, hauteur `40px`
- Bordure inférieure `2px solid var(--accent)` pour l'onglet actif
- Indicateur : `<div class="tab-indicator" style="width: calc(100% / nombre); left: calc((100% - width) / 2);">` animation `width 200ms ease`
- Hover : background `var(--bg-muted)`

### Sheet (panneau bas sur mobile)

Basé sur l'élément `<dialog>` :

- Position : `fixed`, bottom `0`, left `0`, right `0`
- Hauteur : contenu naturel, max‑height `calc(100vh - 80px)`
- Arrière-plan flouté derrière le dialog
- Bouton de fermeture (×) en haut à droite
- Piège de focus (`focus-trap`) à l'intérieur
- Ouverture avec `showModal()` ou attribuer `open` attribut
- Fermeture parEscape (`esc`) ou clic en dehors

### Dialog de confirmation

Remplace `window.confirm` :

- Dialog modale avec `<dialog>` 
- Titre, message, boutons "Annuler" / "Confirmer"
- Piège de focus à l'intérieur
- Bouton "Annuler" par défaut (presser `esc`)
- Retourne une Promise<boolean>

### Toast (succès et erreur, région aria-live)

- Position : fixed, en haut ou en bas selon le contexte
- Durée : auto-disparition après 4s (configurable)
- Région `aria-live="polite"` (ou `assertive` pour erreurs)
- Icone selon le type (succès/erreur/info)
- Titre + message concise
- Bouton fermer (×) accessible

### Skeleton avec shimmer

- Animation `shimmer` 1.4s infinite
- Gradient linéaire 90deg, positions 25%, 37%, 63%
- Rayons `10px` (ou selon le composant)

### EmptyState avec illustration SVG et action

- Illustration SVG inline petite (128×128 ou similaire)
- Titre + message explicatif
- Bouton d'action principal le cas échéant
- Centre de l'écran, espacement généreux

### Badge

- Taille petite, padding `0.2rem 0.5rem`, rayon `999px`
- Police `var(--font-heading)`, poids 700, taille `0.7rem`
- Couleurs selon le contexte (succès, danger, info)

### Avatar

- Taille variable (défaut 48px)
- Fond déterministe hsl() basé sur le nom
- Initiales en texte, police `var(--font-heading)`, poids 800
- Bordure `1px solid var(--border)`, rayon `999px`

## Mise en Page

### Mobile-first (défaut)

- **Zones sûres** : `env(safe-area-inset-top)`, `env(safe-area-inset-right)`, `env(safe-area-inset-bottom)`, `env(safe-area-inset-left)` utilisées pour le padding critique
- **Cibles tactiles** :Minimum 44 px de hauteur pour toutes les actions principales
- **Pas de défilement horizontal** : `overflow-x: hidden` sur le body, conteneurs avec `max-width: 100%`
- **Conteneurs** : `width: min(1120px, 100% - 2rem)`, marge auto

### Personnel (cuisine, service, gestion)

- **Mobile** (≤ 1023 px) :
  - Barre d'onglets en bas avec indicateur actif
  - Barre latérale cachée ou collapsible (hamburger → panel modal)
  - En-tête compact avec seulement les actions essentielles
- **Tablette/Desktop** (≥ 1024 px) :
  - Barre latérale compacte avec navigation complète
  - En-tête avec liens secondaires dans un menu déroulant
- **Indicateur de connexion discret** : lire l'état Socket.io existant sans changer la logique
  - Icone verte quand connecté au restaurant courant
  - Icone grise/blanquette quand déconnecté ou aucune connexion
  - Affiche "Connecté" ou "Déconnecté" en tooltip

### En-tête

- Unique, compact, hauteur 64 px minimum
- À gauche : logo/nom établissement
- Au centre : titre de la page actuelle
- À droite : actions du compte (menu hamburger sur mobile, icône utilisateur sur desktop)
- **Liens secondaires** : dans un menu déroulant (mobile) ou à droite (desktop)

## Pages Client

### Accueil

- En-tête chaleureux avec message de bienvenue
- Barre de recherche en tête
- Cartes de restaurants avec :
  - Dégradé de marque (ambre → orange clair)
  - Initiales ou icône restaurant
  - Informations clés (ville, type de service)
- Pas de contenu below-the-fold sans interaction

### Menu

- **Bandeau restaurant** : nom, statut (open/closed), badges (dine-in, takeaway, delivery)
- **Puces de catégories** : collantes en haut quand on défile, indicateur actif qui suit le défilement
  - `position: sticky`, `top: 64px`, `z-index: 10`
  - Fond semi-transparent, hauteur `32px`
  - Transition `background-color 150ms ease`
- **Cartes de plats** :
  - Image grande taille (aspect ratio 4/3 ou 3/4 selon disponibilité)
  - Remplacement élégant quand pas d'image (initials + prix)
  - Bouton "Ajouter" avec micro-animation rebond du compteur de panier
- **Panier en panneau du bas** :
  - Open/close bouton
  - Liste des articles avec entrées/sorties en douceur
  - Total en évidence
  - Bouton "Passer la commande" en plein width

### Suivi de commande

- **Frise visuelle à 4 étapes** : reçue → en préparation → prête → servie
- Étape courante animée (glisse ou changement de couleur)
- Changements annoncés via `aria-live="polite"` (notification toast en haut)
- Bouton "Rafraîchir" manuel
- Détails de la commande : numéro, articles, total, statut paiement

### Connexion / Inscription / Mot de passe oublié

- Formulaires clairs, centrés
- **Erreurs sous chaque champ** (associé via `<label>` ou `aria-describedby`)
- État de chargement sur le bouton d'envoi
- Liens "Mot de passe oublié?" qui affichent le formulaire dédié
- Validation progressive (pas de submit bloquant)

## Pages Personnel

### Cuisine

- **Arrivée nouvelle commande** :
  - Glissement de la carte dans la colonne appropriée
  - Surbrillance qui s'estompe sur l'élément concerné
  - Vibration courte : `navigator.vibrate(200)` si disponible
  - Bip court (Web Audio API ou son préchargé)
- **Bouton "Son"** : désactivé par défaut, activé par un geste utilisateur (clic/tap)
- **Comptages par colonne** : animés quand un plat passe de/vers la colonne
- **Bouton "Mode lecture"** :
  - Texte plus grand (augmentation 20% de la taille de police)
  - Densité réduite (plus d'espacing entre les lignes)
  - Mémorisé en `localStorage` sous la clé `readingMode`
  - Bascule entre le mode normal et le mode lecture
- **Délai en minutes** : bien lisible, passe en couleur tomate `#D9432F` au-delà de 15 minutes avec icône ⚠️

### Service

- **Montant en évidence** : affiché en gras, avec la couleur statut (payé/non payé)
- **Confirmation d'encaissement** : dans le Dialog de confirmation
- Interface claire avec les commandes par table

### Gestion (carte, tables, personnel)

- **Lignes de liste propres** : alternance de fond, marges cohérentes
- **Création et modification dans un Sheet** (panneau bas modal)
  - Formulaire avec champs validés
  - Boutons "Annuler" / "Enregistrer"
  - Fermeture par Escape ou bouton Annuler
- **Suppression avec Dialog de confirmation**
  - "Êtes-vous sûr de vouloir supprimer cet élément ?"
  - Boutons "Annuler" / "Supprimer"
- **Toast après chaque action** (succès/erreur)
- **Skeleton au chargement** des listes
- **EmptyState** quand la liste est vide (avec illustration SVG et bouton "Créer")

## Mouvement et Accessibilité

### Transitions de page avec View Transitions

```javascript
// Début du transition
document.startViewTransition(() => {
  // Navigation ou changement d'état DOM
});
```

- Durée : 120 ms à 320 ms selon le contexte
- Mouvement porteur de sens uniquement (pas d'animation décorative pure)
- Repli sans animation si `prefers-reduced-motion: reduce` ou si l'API n'est pas supportée

### `@media (prefers-reduced-motion: reduce)`

```css
@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

Seules les changements instantanés ou les fondus très courts (`opacity` 200ms max) sont autorisés.

### Focus visible partout

- `outline: 3px solid var(--focus)` (ou couleur adaptée) sur tous les éléments focusables
- `outline-offset: 2px`
- Ordre de tabulation logique (`tabindex` naturel, pas de sauts illogiques)
- Repères ARIA `aria-label` ou `aria-labelledby` quand le texte n'est pas suffisant

### `<dialog>` avec piégeage du focus

- `showModal()` ou attribuer `open` attribut
- Focus piégé à l'intérieur quand le dialog est ouvert
- Retourne le focus à l'élément qui l'a ouvert quand on ferme
- Bouton de fermeture (×) en haut à droite, accessible

### Texte jusqu'à 200 % sans casse

- Largeurs relatives, pas de `font-size` fixe en px sur le texte principal
- Conteneurs avec `max-width: 100%` et `width: 100%`
- `line-height` suffisant (minimum 1.4)

### `prefers-contrast` et `forced-colors`

- Les couleurs de token `--accent`, `--danger`, `--success` utilisables en `forced-colors` mode
- Pas de dépendance à la nuance de couleur pour transmettre l'information seule
- Remplacement par des icônes et du texte dans `forced-colors` mode

## Finition

- Chaque écran relu aux largeurs : 360 px, 390 px, 768 px, 1280 px
- Contrast WCAG 2.2 AA minimum pour toutes les combinaisons texte/fond
- Tests d'affichage par nouveau composant (Dialog, Toast, Sheet, Tabs, EmptyState)

## Rapport Final

- Liste ce qui a été vérifié par exécution (typecheck, tests, build, taille JS avant/après)
- Ce qui n'a pas pu être vérifié (rendu réel, tactile, vibration, son)
- Au moins un test d'affichage par nouveau composant du système de design