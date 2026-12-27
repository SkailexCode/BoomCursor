# Politique de sécurité

## Signaler une vulnérabilité

Merci de ne **pas** ouvrir d'issue publique pour un problème de sécurité.

Utilisez plutôt le signalement privé de GitHub :
<https://github.com/SkailexCode/BoomCursor/security/advisories/new>
(GitHub → onglet Security → « Report a vulnerability »).

Vous pouvez y décrire le problème, le reproduire si possible, et indiquer
l'impact estimé. Nous accusons réception et coordonnons un correctif avant
toute divulgation publique.

## Versions prises en charge

| Version                         | Prise en charge                |
| ------------------------------- | ------------------------------ |
| Branche `main`                  | ✅ (dernière version publiée)  |
| Versions étiquetées antérieures | ❌ (mettre à jour vers `main`) |

## Notes d'hébergement sûr

- Ne commitez jamais de secrets : `.env` et `.dev.vars` sont ignorés par git.
  Sur Cloudflare, posez les secrets avec `wrangler secret put`
  (`DISCORD_CLIENT_SECRET`, `SESSION_SECRET` ≥ 32 caractères aléatoires,
  par exemple `openssl rand -hex 32`).
- Le serveur WebSocket n'accepte par défaut que les navigateurs venus de
  `localhost`, de la page GitHub Pages du projet ou des déploiements
  `*.workers.dev`. Pour un domaine personnalisé, définissez
  `ALLOWED_ORIGINS` (voir `.env.example`).
- `TRUST_PROXY=true` ne doit être activé que derrière un reverse-proxy de
  confiance : il fait foi à `X-Forwarded-For` pour le rate-limit par IP.
- Les codes de salon privé (6 caractères, tirage crypto) et les limites
  par IP/socket rendent l'énumération de salons impraticable, mais un salon
  reste un espace de jeu entre amis, pas un canal confidentiel.
