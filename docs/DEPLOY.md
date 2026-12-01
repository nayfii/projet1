# Mettre en ligne la version test

Ce guide met l'application en ligne, en Europe, pour que vous puissiez la tester vous-même dans votre navigateur.
Comptez environ 45 minutes, en trois parties : **Supabase** (la base de données), **Vercel** (le site), puis **la première connexion**.

> **Règle de sécurité.** Les clés et mots de passe se collent **uniquement** dans les réglages de Supabase, de Vercel ou de GitHub, jamais dans la conversation avec Claude.
> Gardez-les dans un gestionnaire de mots de passe.

---

## Ce qu'il faut créer

| Service | À quoi il sert | Coût pour la version test |
|---|---|---|
| **Supabase** | Base de données, comptes, fichiers, temps réel. Région **Frankfurt (UE)** | Gratuit (offre Free : le projet se met en pause après 7 jours sans visite ; fichiers de 50 Mo maximum) |
| **Vercel** | Héberge le site, région **Frankfurt** (`fra1`) | Gratuit (offre Hobby, réservée à un usage non commercial : suffisant pour tester ; l'offre Pro sera nécessaire avant de vendre) |
| **Clés d'IA** | ChatGPT, Claude, Gemini | Facturé à l'usage par chaque fournisseur. Au moins **une** clé suffit pour tester |
| **Resend** *(facultatif)* | Envoyer les e-mails (liens de connexion, invitations) à n'importe qui | Gratuit jusqu'à 3 000 e-mails par mois ; il faut un nom de domaine à vous |
| **Moteur vidéo** *(plus tard)* | Fabriquer les MP4 (Motion Design, montage) | Pas encore hébergé : voir la fin du guide |

Les prix ci-dessus viennent des pages publiques des services. Vérifiez-les sur leurs sites avant de passer à une offre payante.

---

## Partie 1 — Supabase (la base de données)

1. Créez un compte sur **supabase.com**, puis cliquez **New project**.
2. Remplissez :
   - **Name** : par exemple `workspace-test` ;
   - **Database password** : cliquez **Generate a password**, puis **copiez-le dans votre gestionnaire de mots de passe** ;
   - **Region** : **Central EU (Frankfurt)**.
3. Cliquez **Create new project** et attendez 2 minutes.
4. Notez ces informations (dans votre gestionnaire de mots de passe) :
   - **Project ref** : *Project Settings → General → Project ID* (une suite de 20 lettres) ;
   - **Project URL** : *Project Settings → Data API* (`https://<project ref>.supabase.co`). **Attention** : ce n'est pas l'adresse de la page Supabase dans votre navigateur (`supabase.com/dashboard/project/…`), qui ne marche pas ;
   - **Publishable key** : *Project Settings → API Keys* (commence par `sb_publishable_`) ;
   - **Secret key** : même page, section *Secret keys* (commence par `sb_secret_`). Si aucune n'existe, cliquez **Add new secret key** ;
   - **Access token** : cliquez votre avatar en haut à droite → **Account preferences → Access Tokens → Generate new token**.

### Brancher Supabase sur GitHub

La base est installée automatiquement depuis GitHub (cet environnement de travail ne peut pas joindre Supabase directement).

1. Sur **github.com/nayfii/projet1** : **Settings → Secrets and variables → Actions → New repository secret**.
2. Créez ces trois secrets (le nom exactement comme écrit, la valeur que vous avez notée) :

| Nom | Valeur |
|---|---|
| `SUPABASE_ACCESS_TOKEN` | l'access token |
| `SUPABASE_PROJECT_REF` | le project ref |
| `SUPABASE_DB_PASSWORD` | le mot de passe de la base |

3. Écrivez à Claude « secrets Supabase ajoutés » : il lance l'installation de la base et vérifie qu'elle a réussi.

---

## Partie 2 — Vercel (le site)

### Préparer la clé de protection des données (Hide)

Sur votre Mac, ouvrez l'application **Terminal**, collez cette ligne et appuyez sur Entrée :

```
openssl rand -base64 32
```

Copiez le résultat dans votre gestionnaire de mots de passe : c'est votre `HIDE_ENCRYPTION_KEY`.
**Ne la perdez pas et ne la changez pas** : sans elle, les données masquées des anciennes conversations ne peuvent plus être affichées.

### Créer le site

1. Créez un compte sur **vercel.com** avec **Continue with GitHub**, et autorisez Vercel à voir le dépôt `nayfii/projet1`.
2. **Add New… → Project**, choisissez `projet1`, cliquez **Import**.
3. **Project Name** : par exemple `workspace-test` (l'adresse du site en dépendra : `https://workspace-test.vercel.app` si elle est libre).
4. Ouvrez **Environment Variables** et ajoutez :

| Nom | Valeur |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | la Project URL, de la forme `https://<project ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | la publishable key |
| `SUPABASE_SECRET_KEY` | la secret key |
| `HIDE_ENCRYPTION_KEY` | la clé générée dans le Terminal |
| `PLATFORM_ADMIN_EMAILS` | votre adresse e-mail (vous aurez la console « Plateforme »). Une seule fois : ensuite, ajoutez les membres de notre équipe depuis **Plateforme → Équipe** |
| `NEXT_PUBLIC_DEFAULT_LOCALE` | `fr` |
| `OPENAI_API_KEY` | votre clé OpenAI *(si vous en avez une avec du crédit)* |
| `ANTHROPIC_API_KEY` | votre clé Anthropic *(si vous en avez une)* |
| `GOOGLE_GENERATIVE_AI_API_KEY` | votre clé Gemini *(d'un projet Google avec facturation activée)* |
| `EMBEDDINGS_PROVIDER` | `openai`, ou `google` si vous n'avez qu'une clé Gemini |

   Sans aucune clé d'IA, ajoutez `AI_FAKE_PROVIDER` = `true` : l'IA est alors simulée (réponses marquées « [TEST] »), utile seulement pour cliquer partout.

5. Cliquez **Deploy**. Ce premier déploiement part de la branche `main`, presque vide : **il peut échouer, c'est normal**.
6. Dites à Vercel d'utiliser la branche du projet : **Settings → Environments → Production → Branch Tracking**, remplacez `main` par `claude/amazing-davinci-5th459`, enregistrez.
7. Notez l'adresse du site (**Settings → Domains**, par exemple `https://workspace-test.vercel.app`), puis ajoutez la variable :

| Nom | Valeur |
|---|---|
| `NEXT_PUBLIC_APP_URL` | l'adresse du site, sans `/` à la fin |

8. **Deployments → les trois points du dernier déploiement → Redeploy**. Attendez la coche verte (3 à 5 minutes).

### Relier les e-mails de connexion au site

1. Sur GitHub, ajoutez un dernier secret : `APP_URL` = l'adresse du site.
2. *(Facultatif, pour envoyer des e-mails à d'autres personnes que vous)* créez un compte **Resend**, vérifiez votre nom de domaine, créez une clé API, puis ajoutez les secrets GitHub :
   `SMTP_HOST` = `smtp.resend.com`, `SMTP_PORT` = `587`, `SMTP_USER` = `resend`, `SMTP_PASSWORD` = la clé Resend,
   `SMTP_SENDER_EMAIL` = par exemple `no-reply@votre-domaine.fr`, `SMTP_SENDER_NAME` = le nom affiché.
3. Écrivez à Claude « APP_URL ajouté » : il applique les réglages de connexion (adresse du site, modèles d'e-mails, serveur d'e-mails).

Sans Resend, Supabase envoie lui-même **2 e-mails par heure au maximum, et seulement aux membres de votre équipe Supabase** : cela suffit pour vous connecter vous-même. Ses e-mails sont alors les siens, en anglais : « Confirm your signup » pour une première connexion (l'adresse doit être confirmée), puis « Your Magic Link ». Le lien doit être ouvert **dans le navigateur où vous l'avez demandé**. Pour un collègue, le lien d'invitation s'affiche aussi à l'écran : vous pouvez le copier et le lui envoyer.

---

## Partie 3 — Première connexion

1. Ouvrez l'adresse du site, entrez **votre** e-mail (celui de `PLATFORM_ADMIN_EMAILS`), cliquez le lien reçu.
2. Allez sur **/platform/plans** (ajoutez `/platform/plans` à la fin de l'adresse) et créez une offre :
   nom, places, crédits par mois, crédits vidéo, prix par place, et **activez « Offre attribuée aux nouvelles inscriptions »**.
3. Revenez à l'adresse du site : l'assistant de démarrage vous fait créer votre entreprise.
4. Testez : conversation, mémoire, Hide, agents, administration (**/admin**), et la console de notre équipe (**/platform**).

Un compte de notre équipe qui appartient aussi à une entreprise arrive sur la console à chaque connexion ; dans l'espace entreprise, le menu du compte (en bas à gauche) propose **Console Cendr** pour y revenir.
5. Pour donner la console à un collègue de notre équipe : **/platform/team** → son adresse → **Donner l'accès**. Il l'aura à sa première connexion avec cette adresse (rien à changer sur Vercel).

### Si le site dit « Cendr est sur invitation » à votre propre adresse

Votre adresse n'est pas reconnue comme membre de notre équipe sur ce site : `PLATFORM_ADMIN_EMAILS` ne la contient pas
pour cet environnement (Vercel distingue *Production* et *Preview* : la variable doit être cochée pour celui du site
ouvert, puis **Redeploy**), ou la connexion n'est pas passée par le site. Sans attendre Vercel, ajoutez-vous à l'équipe
directement dans la base (même base pour la production et l'aperçu) :

1. **supabase.com** → votre projet → **SQL Editor** → **New query**.
2. Collez ceci en remplaçant l'adresse par la vôtre (celle avec laquelle vous vous êtes déjà connecté au moins une fois) :

```sql
with person as (
  select id from auth.users where lower(email) = lower('votre-adresse@exemple.fr')
), granted as (
  insert into public.platform_admins (user_id) select id from person on conflict do nothing returning user_id
)
insert into public.audit_log (scope, actor_id, action, target_type, target_id)
select 'platform', user_id, 'platform_admin.granted', 'user', user_id::text from granted;
```

3. **Run** : « Success. No rows returned » est la bonne réponse (la relancer ne change rien).
4. Rechargez le site : vous arrivez sur la console. Créez votre entreprise dans **Entreprises** (une offre d'abord dans
   **Offres** si la liste est vide) avec votre adresse comme propriétaire, puis ouvrez le lien d'invitation.

Notez ce qui va et ce qui ne va pas, avec la page et ce que vous avez cliqué : Claude corrigera.

---

### Connexion par mot de passe

Rien à faire de plus : les règles (10 caractères minimum, lettres et chiffres) partent en ligne avec la prochaine mise à
jour de la base. **Vérifiez seulement que « Confirm email » reste activé** dans Supabase (*Authentication → Sign In / Providers →
Email*) : c'est ce qui empêche quelqu'un de se connecter avec une adresse qui n'est pas la sienne.

## Partie 4 — Brancher les vraies IA (ChatGPT, Claude, Gemini)

Chaque fournisseur facture à l'usage : il faut **un compte, du crédit et une clé** chez chacun. Les clés se collent
**uniquement dans Vercel**, jamais dans la conversation.

1. **ChatGPT (OpenAI)** — sur **platform.openai.com** : *Settings → Billing → Add to credit balance* (10 à 20 $ suffisent
   pour tester). Si vous n'avez pas encore de clé dans Vercel : *API keys → Create new secret key*.
   Cette clé sert aussi à la recherche dans les documents, à la dictée et aux avatars.
2. **Claude (Anthropic)** — sur **console.anthropic.com** : *Settings → Billing → Buy credits* (5 $ minimum), puis
   *API keys → Create Key*. Pour que Claude puisse **chercher sur internet**, activez la recherche web dans les
   réglages de l'organisation de la console (*Settings → Privacy*, option « Web search »). ChatGPT et Gemini n'ont
   rien à activer.
3. **Gemini (Google)** — sur **aistudio.google.com** : *Get API key → Create API key*, puis **activez la facturation**
   (*Set up billing*, une carte bancaire). Sans facturation, Google peut utiliser les données pour améliorer ses produits.
4. **Vercel** — projet → *Settings → Environment Variables* (environnement *Production*) :

   | Nom | Valeur |
   |---|---|
   | `OPENAI_API_KEY` | la clé OpenAI |
   | `ANTHROPIC_API_KEY` | la clé Anthropic |
   | `GOOGLE_GENERATIVE_AI_API_KEY` | la clé Gemini |
   | `EMBEDDINGS_PROVIDER` | `openai` |

   **Supprimez `AI_FAKE_PROVIDER`** s'il existe (sinon l'IA reste simulée). Puis *Deployments → ⋯ → Redeploy* : les
   variables ne comptent qu'après un nouveau déploiement.
5. **Vérifier** — connecté avec votre compte de l'équipe, ouvrez **/platform/health** et cliquez **« Tester chaque modèle »** :
   chaque ligne doit être verte. Sinon, la raison est écrite en clair sur la ligne (clé absente, clé refusée, compte
   sans crédit, modèle introuvable).
6. **Dans l'entreprise** — *Administration → Modèles* : cochez les modèles autorisés, choisissez le modèle par défaut ou
   Auto. Les documents ajoutés avant l'arrivée d'une clé OpenAI avec crédit sont retrouvés par leurs mots ; ajoutez-les
   de nouveau pour qu'ils le soient aussi par le sens.

*Facultatif :* pour que Claude puisse lancer lui-même les tests avec les vraies IA, ajoutez les mêmes clés dans les
réglages de l'environnement Claude Code (menu de l'environnement dans la barre de titre de la session → *Edit*), sous les
mêmes noms. Une nouvelle session les prend en compte.

---

## Partie 5 — Versions, aperçu et Debug avec Claude Code (console de notre équipe)

Une fois fait, **rien ne part en ligne sans votre clic** sur « Lancer » (Plateforme → Versions). Comptez 15 minutes.

1. **Un jeton GitHub** — sur github.com : votre photo → *Settings → Developer settings → Personal access tokens →
   Fine-grained tokens → Generate new token*. Nom : « Console Cendr » ; *Repository access* : **Only select
   repositories** → `nayfii/projet1` ; *Permissions* → *Repository permissions* : **Actions**, **Contents**,
   **Pull requests** et **Workflows** en *Read and write*. Générez, copiez-le.
2. **Collez ce même jeton à deux endroits** :
   - Vercel → *Settings → Environment Variables* : `GITHUB_RELEASE_TOKEN` ;
   - GitHub → dépôt → *Settings → Secrets and variables → Actions → New repository secret* : `RELEASE_TOKEN`.
3. **GitHub → dépôt → *Settings → Actions → General*** : *Workflow permissions* → **Read and write permissions**, et
   cochez **Allow GitHub Actions to create and approve pull requests**. Enregistrez.
4. **Claude Code (partie Debug)** — dans les mêmes secrets GitHub, ajoutez **l'un des deux** :
   - `ANTHROPIC_API_KEY` : une clé de **console.anthropic.com** (facturée à l'usage) ;
   - `CLAUDE_CODE_OAUTH_TOKEN` : avec un abonnement Claude Pro ou Max, tapez `claude setup-token` dans un terminal
     où Claude Code est installé, et collez le jeton affiché.
5. **Vercel → *Settings → Environments → Production → Branch Tracking*** : remplacez la branche par **`production`**,
   enregistrez. Puis *Deployments → ⋯ → Redeploy* (pour que `GITHUB_RELEASE_TOKEN` soit pris en compte).
   Le site reste sur sa version actuelle jusqu'au premier lancement.
6. **Premier lancement** — **/platform/releases** → « **Lancer la v1.1** ». En quelques minutes : la base est mise à
   jour, puis le site, pour toutes les entreprises. Ensuite **/platform/preview** montre la vérification faite avec
   un gérant et une employée de démonstration (entreprise fictive « Démo — vérification »).

Ensuite, à chaque fois :
- **Debug** (**/platform/debug**) : décrivez le problème → « Envoyer à Claude Code » → quelques minutes plus tard,
  « Voir les changements », puis **Accepter** ou **Refuser**.
- **Versions** : la liste « Prochaine version » montre tout ce qui a été accepté ou ajouté depuis ; « Lancer » publie.
- **Aperçu** : « Vérifier maintenant » refait la vérification de la version en ligne.

---

## Partie 6 — Passer la V1.1 en production

**État aujourd'hui.** Le code de la V1.1 est sur la branche `preview/audit-securite-perf-visuel`. Vercel en publie un
**aperçu** à chaque envoi. Cet aperçu utilise la base de production **sans** les migrations de la V1.1 : les nouveautés
qui en ont besoin y disent « Bientôt disponible » au lieu de planter. **La production n'a pas changé.**

### 1. Avant de lancer : sauvegarde

- **Supabase → Database → Backups.** Sur l'offre gratuite, il n'y a pas de sauvegarde automatique. L'offre Pro en fait
  une par jour, gardée 7 jours, en Europe. **À décider avant d'avoir de vrais clients.**
- Les 8 migrations de la V1.1 **ajoutent** des tables, des colonnes, des règles et des fonctions. Elles ne suppriment
  aucune donnée. Un test automatique le vérifie à chaque contrôle (`tests/unit/migrations-safety.test.ts`).

### 2. Réglages à ajouter

| Où | Nom | Pourquoi | Obligatoire ? |
|---|---|---|---|
| Vercel → Environment Variables | `CRON_SECRET` | Protège l'horloge des workflows. Générer : `openssl rand -base64 32` | Oui pour les workflows planifiés et les e-mails |
| GitHub → Secrets | `CRON_SECRET` | La **même valeur** que dans Vercel | Idem |
| GitHub → Variables (onglet *Variables*) | `APP_URL` | L'adresse du site en production (ex. `https://app.cendr.fr`). Sert à l'horloge (toutes les 5 min) et à la surveillance (toutes les 10 min) | Oui |
| Vercel | `INTEGRATIONS_ENCRYPTION_KEY` | Chiffre les connexions aux applications. Générer : `openssl rand -base64 48`. **Ne plus jamais la changer** une fois des connexions créées | Oui pour les intégrations |
| Vercel | `GOOGLE_OAUTH_CLIENT_ID` / `_SECRET`, `MICROSOFT_…`, `SLACK_…`, `NOTION_…`, `CANVA_…` | Les applications enregistrées par notre équipe chez chaque service (docs/INTEGRATIONS.md) | Seulement pour les services voulus |
| Vercel | `IMPORT_TUTORIAL_VIDEO_URL` | La vidéo d'aide de l'import, quand elle existe | Non |

La liste complète est dans `.env.example`. Un test vérifie que chaque réglage lu par le code y figure.

### 3. Lancer

1. Fusionner la branche de la V1.1 dans la branche de développement `claude/amazing-davinci-5th459`, celle d'où part
   « Lancer » (variable `RELEASE_SOURCE_BRANCH`). Les tâches planifiées de GitHub (horloge, surveillance) ne tournent
   que depuis la **branche par défaut** du dépôt : leurs fichiers (`.github/workflows/workflows-tick.yml`,
   `uptime.yml`) doivent aussi y être.
2. Notre console → **Versions** → « **Lancer** » : la base d'abord (les 8 migrations), puis le site, pour toutes les
   entreprises. Ensuite, la vérification avec le gérant et l'employée de démonstration.
3. Notre console → **Santé** : les fournisseurs d'IA, puis **Opérations** : l'horloge doit passer à « À l'heure »
   dans les 5 minutes (sinon, `CRON_SECRET` ou `APP_URL` manque).
4. GitHub → **Actions → Uptime** : un passage vert toutes les 10 minutes. Un passage rouge vous est envoyé par e-mail.

### 4. Revenir en arrière

- **Le site** : Vercel → *Deployments* → la version précédente → **Instant Rollback** (moins d'une minute).
  L'ancien site fonctionne avec la nouvelle base, puisque les migrations n'ont fait qu'ajouter.
- **La base** : on ne « défait » pas une migration en production. En cas de problème de données, on restaure la
  sauvegarde (offre Pro), après analyse. C'est pour cela que la sauvegarde passe avant le lancement.

### 5. Accès pendant cette première phase

- L'inscription reste **sur invitation de notre équipe** (« Inscription libre » désactivée dans notre console).
- Aucune donnée d'entreprise n'est publique. Seuls `/api/health` (en ligne ou non, sans donnée) et `/api/version`
  répondent sans connexion. L'horloge et les webhooks des workflows vérifient chacun leur propre secret.

## Ce qui ne marchera pas encore en ligne

- **Les vidéos** (Motion Design, montage) : l'aperçu animé fonctionne, mais le MP4 reste « En attente » tant que le moteur vidéo n'est pas hébergé (il demande un serveur à part, en Europe : décision à prendre, question 14 de `docs/STATUS.md`). La page **Plateforme → État des fournisseurs** l'indique comme « Bloqué » au bout de 3 minutes.
- **Clips vidéo de plus de 50 Mo** : refusés sur l'offre gratuite de Supabase.
- **Gros fichiers (corrigé le 2026-12-01, à vérifier une fois en ligne)** : Vercel refuse tout envoi de plus de 4,5 Mo
  vers le site. Les pièces jointes (jusqu'à 10 Mo), les documents de mémoire (jusqu'à 20 Mo) et les images de Studio
  (jusqu'à 8 Mo) partent désormais **directement vers le stockage** (Supabase, en Europe), comme les vidéos et les
  enregistrements de réunion : le site ne reçoit plus le fichier, il le vérifie ensuite. Testé ici avec un fichier de
  6 Mo dans une conversation et dans une mémoire, et une image de 2 Mo dans Studio. **À vérifier sur l'aperçu Vercel** :
  joindre un fichier de 6 Mo à une conversation, ajouter un document de 6 Mo à une mémoire, ajouter une image de 2 Mo
  dans Studio (voir l'aide-mémoire ci-dessous). Les enregistrements, la dictée, l'avatar et l'import de connaissances
  restaient déjà sous la limite.
- **Connexion Google** : pas encore configurée (le bouton reste caché).
- **Recherche par le sens dans les documents** : il faut une clé OpenAI avec du crédit (ou Gemini avec `EMBEDDINGS_PROVIDER=google`). Sinon les documents sont retrouvés par leurs mots.
- Les fournisseurs d'IA ne traitent **pas** forcément les données en Europe (aucune option de résidence européenne n'est configurée).

## Pour Claude (aide-mémoire technique)

- Base : workflow `.github/workflows/deploy-database.yml` (migrations `supabase db push`, puis `scripts/supabase-production-config.mjs` + `supabase config push` quand `APP_URL` est défini). Il ne fait rien, avec une notice, tant que les secrets manquent. La démo (`supabase/seed.sql`) n'est jamais envoyée.
- Site : Vercel, `vercel.json` (`fra1`), branche de production `claude/amazing-davinci-5th459`. Variables : `.env.example`.
- Image du moteur vidéo : vérifiée par `.github/workflows/worker-image.yml` (construite, non publiée).
- V1.1 : `docs/OBSERVABILITY.md` (journaux, `/api/health`, `uptime.yml`, panneau Opérations), `docs/DICTATION.md`, `docs/WORKFLOWS.md`, `docs/INTEGRATIONS.md`. Routes publiques du proxy : `/api/health`, `/api/version`, `/api/cron/`, `/api/workflows/hooks/` (chacune vérifie son propre secret quand elle agit).
- **Taille des envois — envois directs (fait le 2026-12-01 ; reste à voir sur Vercel).** Les fonctions Vercel acceptent environ 4,5 Mo de corps de requête (au-delà, Vercel répond 413 lui-même) et une action serveur Next.js 1 Mo. Les trois envois concernés passent désormais **directement du navigateur au bucket privé**, sur le schéma déjà utilisé par les imports de réunion et les clips vidéo (docs/SECURITY.md « Direct uploads », module `src/modules/uploads`) : (1) `POST /api/conversations/[id]/attachments/upload-url`, `POST /api/memory/[spaceId]/documents/upload-url` et l'action `startImageUpload` de Studio vérifient le droit avec la session de la personne, l'extension et la taille annoncée, ouvrent un ticket (`upload_tickets`, migration `20261201300001`) et rendent une URL d'envoi signée (2 h) pour un objet au chemin choisi par le serveur ; (2) le navigateur envoie le fichier typé (`file.slice(0, size, type)`, `uploadToSignedUrl`) : types et taille du bucket s'appliquent ; (3) `…/confirm` et `confirmImageUpload` réclament le ticket une fois, revérifient le droit, la taille et le type stockés, les premiers octets (requête `Range`), lisent le texte depuis le stockage et écrivent la ligne comme avant ; tout refus supprime l'objet. Le balayage `sweepUploads` (`runMaintenance`, horloge) supprime au bout de 24 h ce qui n'a jamais été enregistré. Aucun JavaScript ajouté au premier chargement du chat (le module d'envoi, 0,6 Ko gzip, est chargé au premier fichier). Anciennes portes gardées **une version** pour les onglets ouverts : `POST /api/conversations/[id]/attachments`, `POST /api/memory/[spaceId]/documents`, l'action `uploadImage` — **à retirer avec la version suivante** (et alors resserrer les politiques d'écriture du stockage : seul un ticket aura besoin d'écrire). **À vérifier sur l'aperçu Vercel** (impossible ici) : un fichier de 6 Mo joint dans le chat, un document de 6 Mo en mémoire, une image de 2 Mo dans Studio ; que la politique de contenu (`connect-src`) laisse passer l'adresse Supabase (déjà le cas pour les réunions) ; que l'horloge (`/api/cron/workflows`) renvoie bien `uploads` dans son résumé ; la limite de taille par fichier du projet Supabase (50 Mo sur l'offre gratuite, au-dessus de nos 20 Mo). Sous la limite de toute façon : `/api/knowledge-import/extract` (4 Mo), import de transcription (4 Mo), parties d'enregistrement (≈ 240 Ko par minute), dictée, photo d'avatar (recadrée à 1024 px).
