# KELBAIL — Passage du prototype à la production

## État réel

- **Front actuel** : une démonstration (React/Vite et `localStorage`). Les comptes, paiements et billets d'essai ne sont **PAS** utilisables en production.
- **Correction de sécurité livrée** : achat réel verrouillé par défaut, aucun code USSD/numéro marchand proposé, aucune fausse confirmation, QR masqué tant qu'un billet est en attente.
- **Backend fourni en code** : migrations PostgreSQL/RLS, réservations transactionnelles, entrée unique par QR, facturation PayDunya et webhook vérifié.
- **À faire impérativement** : provisionner une **base Supabase dédiée à KELBAIL**, appliquer les migrations, configurer PayDunya, adapter les pages à Supabase Auth et aux nouvelles tables, déployer et passer les tests intégrés. **Ne pas activer les paiements réels avant cela.**

## Prévisualisation sûre (sans facturation)

```bash
cp .env.example .env
npm ci
npm test
npm run dev
npm run build
```

`VITE_KELBAIL_MODE=demo` autorise exclusivement les **billets de test** (statut `en_attente`). Si cette variable n'est pas définie, l'achat est désactivé (fail-closed). Il n'existe **aucune valeur** qui active le paiement réel avec le client `localStorage`.

## Backend pour la production

1. Créer un **projet Supabase neuf dédié** à KELBAIL (ne pas réutiliser une base d'un autre projet). Activer Supabase Auth. Paramétrer les domaines autorisés et les emails.
2. Appliquer, dans l'ordre, les migrations de `supabase/migrations/`. Contrôler leur exécution sur une base de test et exécuter `supabase/tests/security_assertions.sql`. Les tables publiques ont RLS activée, et seules les RPC peuvent modifier les données sensibles.
3. Configurer les secrets **uniquement côté Supabase Edge Functions** :
   - `PAYDUNYA_MASTER_KEY`, `PAYDUNYA_PRIVATE_KEY`, `PAYDUNYA_TOKEN`;
   - `PAYDUNYA_MODE=test` pour la sandbox (passer à `live` seulement après validation contractuelle et tests);
   - `KELBAIL_WEB_ORIGIN=https://<votre-domaine>` (origine exacte, sans slash final).
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` sont généralement fournis par Supabase à ses fonctions hébergées. Ne jamais placer la clé `SERVICE_ROLE` dans le client Vite ou GitHub.
4. Déployer séparément `kelbail-checkout` (JWT obligatoire) et `kelbail-paydunya-webhook` (pas de JWT : vérification auprès du PSP à chaque notification). `supabase/config.toml` contient ces règles.
5. Intégrer le frontend avec **Supabase Auth**, les tables `kb_events`/`kb_orders`/`kb_tickets` et les RPC côté authentifié : `kb_reserve`, `kb_scan`. Le checkout doit appeler la fonction Edge `kelbail-checkout` pour obtenir l'URL de paiement, et seulement rediriger l'acheteur. **Ne jamais confirmer un paiement depuis le navigateur**, ni depuis le retour d'une redirection.
6. Le webhook récupère le jeton PayDunya, vérifie l'état réel **via l'API PayDunya**, compare la référence de commande, le montant et le hash du marchand, puis appelle `kb_confirm_verified_payment` avec le rôle serveur. Un seul paiement ne peut créditer qu'une commande ; les notifications répétées sont idempotentes.
7. Les billets d'admission ne sont créés que par le RPC de confirmation. `kb_scan` verrouille chaque billet et interdit que deux scanners valident simultanément le même QR.

**Important** : le frontend actuel reste volontairement **demo-only**. Ce dépôt n'a pas encore d'adaptateur frontend complet pour le nouveau backend. Mettre les secrets et les migrations ne suffit pas à lancer les ventes. Ne supprimer le verrouillage qu'après migration complète de l'authentification, des pages organisateurs et du checkout vers le serveur.

## Scénarios de validation bloquants

- Deux appareils réservent simultanément les dernières places : aucune survendue.
- Même clé d'idempotence envoyée deux fois : une seule commande.
- Paiement inventé côté client, fausse IPN, mauvais montant, mauvais jeton ou hash : **aucun billet**.
- Commande expirée payée trop tard : statut `refund_required`, **aucun billet** ; traiter le remboursement.
- IPN rejouée : aucun billet supplémentaire.
- Un staff d'un autre événement ne peut pas scanner le billet.
- Deux scanners présentent le même QR simultanément : un seul statut `valid`.
- Acheteur A ne peut pas voir les commandes/billets de l'acheteur B.
- Redémarrage navigateur/appareil : les données de production restent en base ; le mode démo local n'est jamais présenté comme persistant.
- Audit Supabase `get_advisors` (sécurité + performance) et tests de charge avant l'ouverture.
- Un paiement échoué ou une panne PSP ne crée jamais de billet actif.

Documentation PSP : https://developers.paydunya.com/doc/FR/http_json

## Évolutions encore nécessaires

Envois transactionnels d'emails, uploads sécurisés, gestion organisateurs en serveur, remboursements automatisés, observabilité, alertes, sauvegardes, monitoring, conditions commerciales et RGPD. Le présent socle traite le **chemin financier critique**, mais ne valide pas toute la plateforme.
