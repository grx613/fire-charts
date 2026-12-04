# FiRe Charts

[English](README.md) · [Русский](README.ru.md) · [Español](README.es.md) · **Français**

Un terminal de graphiques boursiers gratuit pour le navigateur. Vous l'ajoutez à votre page,
vous lui fournissez vos données, et vous obtenez des onglets, plusieurs graphiques à l'écran,
99 outils de dessin et 107 indicateurs : ce que les plateformes de graphiques réservent
d'habitude aux abonnés.

![FiRe Charts : quatre graphiques avec indicateurs, une liste de surveillance et la barre de dessin](docs/img/trading.png)

**[Démo en direct](https://fire.bothub.chat/fr/developers#demo)** — la bibliothèque à l'œuvre dans votre navigateur,
rien à installer.

- **Gratuit, licence MIT-0.** Utilisez-la dans des produits commerciaux, modifiez-la,
  distribuez-la. Ni mention, ni lien, ni logo, ni demande d'autorisation.
- **Vos propres données.** La source de données tient en deux petites fonctions : `resolveSymbol` et `getBars`.
- **Sans compilation ni dépendances**, en dehors du moteur de graphique. De simples modules ES.
- **Exécute Pine Script.** Collez tel quel un indicateur ou une stratégie écrits en Pine Script
  (compatible avec TradingView, versions 5 et 6) : 86 % des scripts open source que nous avons
  essayés fonctionnent sans modification. Le langage de formules de la bibliothèque, plus simple,
  est là aussi.
- **En production** sur [BotHub FiRe](https://fire.bothub.chat/fr/trading), où elle fait tourner
  la section Trading pour les actions, les devises, les matières premières et les cryptos.

## Ce qu'elle contient

| | |
|---|---|
| Onglets | Jusqu'à 40 onglets, chacun avec sa propre disposition ; on les renomme d'un double clic et on les réordonne en les faisant glisser (sur écran tactile, d'abord un appui long) |
| Dispositions | De 1 à 16 graphiques à l'écran : grilles de 1, 2, 3, 4, 6, 8, 9, 12 et 16, et « un grand et plusieurs petits », chaque graphique avec son propre symbole et son unité de temps. Les graphiques d'un onglet peuvent partager le symbole, l'unité de temps, le réticule et la position dans le temps. Seize graphiques restent légers : chargement en file d'attente, une seule requête pour des graphiques identiques, rafraîchissements espacés, affichage compact des petits graphiques — [docs/API.md](docs/API.md#layouts-and-links) |
| Unités de temps | De 1 minute à 1 mois — selon ce que propose votre source de données — et sur mesure : 45 minutes, 3 heures, 2 jours, un trimestre, un an ou toute autre, que la bibliothèque construit à partir de vos unités existantes en suivant la séance de bourse ; à la seconde si votre source a des barres d'une seconde ; une étoile place n'importe quelle unité de temps en bouton sur la barre ou l'en retire ; l'historique se charge quand on fait défiler vers la gauche |
| Types de graphique | 16 : chandeliers, chandeliers creux, barres, Heikin Ashi, haut-bas, colonnes, ligne, ligne avec marqueurs, ligne en escalier, aire, ligne de base et, avec leur propre axe, Renko, Line Break, Kagi, point et figure et barres de range (bloc selon l'ATR ou de taille fixe) |
| Échelles | Normale, logarithmique, en pourcentage ; l'échelle des prix peut être inversée (Alt+I) |
| Fenêtres et écrans | Un graphique ou tout l'onglet dans sa propre fenêtre de navigateur (`providers.window`), placée sur l'écran voisin avec l'autorisation de gestion des fenêtres du navigateur ; groupes de liaison par couleur : un symbole (et, si vous le souhaitez, l'unité de temps) ouvert dans une fenêtre s'ouvre dans les autres de son groupe, et les dessins sont les mêmes dans toutes les fenêtres (`BroadcastChannel`). « Un symbole sur quatre unités de temps » : semaine, jour, 4 heures et l'unité actuelle dans un nouvel onglet, d'un bouton ou avec Alt+0 |
| Clavier | Tapez une lettre et la recherche de symbole s'ouvre ; les chiffres fixent l'unité de temps (`15`, `4h`, `1d`, `1M`), Alt+I inverse l'échelle des prix, Alt+H / Alt+V tracent des lignes au réticule, Alt+L / Alt+R commencent une ligne de tendance / un retracement de Fibonacci, Alt+1…9 choisissent une disposition ; l'aide-mémoire s'ouvre avec `?` |
| Comparaison | Jusqu'à 5 autres symboles en lignes sur le même graphique ; l'échelle passe en pourcentage depuis la première bougie visible et se recalcule au défilement et au zoom. Les horaires de cotation et les jours fériés différents sont alignés sur les bougies du symbole principal |
| Expressions | Tapez `SBER/IMOEX`, `SBER-SBERP`, `2*GAZP-LKOH` ou `BTC/ETH` dans la recherche de symbole : un graphique en chandeliers du ratio ou de l'écart de jusqu'à trois symboles, construit à partir de leurs propres bougies de votre source ; indicateurs, dessins et unités de temps y fonctionnent comme sur n'importe quel symbole ([docs/API.md](docs/API.md#expressions)) |
| Indicateurs | 107, jusqu'à 40 sur un graphique, en cinq rubriques. Tendance : MA, EMA, WMA, HMA, VWMA, DEMA, TEMA, SMMA, KAMA, ALMA, ZLEMA, T3, McGinley, courbe et canal de régression linéaire, ruban de moyennes mobiles, croisement de moyennes, nuage d'Ichimoku, SuperTrend, SAR parabolique, Chandelier Exit, Alligator, VWAP (avec bandes par séance, semaine ou mois, et ancré à une date), ADX/DMI, Aroon, Vortex, CHOP (tendance ou range). Oscillateurs : RSI, MACD, stochastique, RSI stochastique, KDJ, CCI, Williams %R, Momentum, ROC, TRIX, Awesome et Accelerator, Gator, OsMA, DeMarker, Heikin Ashi RSI (HARSI), PPO, TSI, Ultimate, Chande, Connors RSI, Schaff Trend Cycle, Fisher, Relative Vigor, KST, Coppock, DPO, Elder Ray, Balance of Power, compression de volatilité (squeeze). Volume : OBV, MFI, CMF, A/D, Chaikin, Force Index, Market Facilitation Index (BW MFI), Klinger, oscillateur de volume, volume relatif, NVI, PVI. Volatilité : bandes de Bollinger, %B et largeur de bande, canaux de Keltner et de Donchian, enveloppes, enveloppe de Nadaraya-Watson (sans recalcul du passé), ATR et bandes ATR, volatilité historique, Mass Index, Ulcer Index. Niveaux : points pivots (classiques, Fibonacci, Camarilla, Woodie), niveaux du jour / de la semaine / du mois précédents, niveaux de probabilité de range ATR, plus haut et plus bas sur 52 semaines, Fibonacci automatique, ZigZag, fractales, séances de bourse. Une fenêtre avec recherche, favoris et description de chaque indicateur ; des paramètres avec libellés et bornes. La moitié la moins utilisée se charge à la demande — [docs/API.md](docs/API.md#indicators) |
| Outils de dessin | 99 : ligne de tendance, demi-droite, ligne prolongée, ligne d'information, angle de tendance, ligne en croix, flèche, marqueur fléché, lignes, demi-droites et segments horizontaux et verticaux, ligne de prix, canaux parallèles et canaux de prix (d'un point à l'autre ou prolongés à droite et à gauche, au choix), tendance de régression, haut/bas plat, canal disjoint, fourchettes (Andrews, Schiff, Schiff modifiée, intérieure) et éventail de fourchette, retracement, extension, canal et zones temporelles de Fibonacci, temps basé sur la tendance, éventail et arcs de résistance de vitesse, cercles, spirale et biseau, boîte, carré, carré fixe et éventail de Gann, rectangle, cercle, triangle, ellipse, rectangle pivoté, polyligne, tracé, arc, courbe, double courbe, pinceau, surligneur, texte, étiquettes, règle, position longue et courte, plage de prix, plage de dates, profil de volume d'une plage, vagues d'Elliott (avec les combinaisons double et triple), figures chartistes (avec le Cypher), lignes cycliques, cycles temporels, sinusoïde ; notes, bulles, commentaires, étiquettes et notes de prix, panneaux, épingles, drapeaux, marques fléchées, icônes, emoji et tableaux (notes, textes et tableaux peuvent être fixés à l'écran) ; VWAP ancré et profil de volume ancré, prévision, motif de barres, flux fantôme, secteur, plage de date et de prix — [docs/API.md](docs/API.md#drawing-tools) |
| Positions | Position longue et courte : zones d'objectif et de stop avec prix et pourcentage, ratio gain/risque, taille de position selon le capital du compte et le risque par trade ; le dessin indique lequel des deux le prix a atteint en premier |
| Vagues et figures | Impulsion, correction et triangle d'Elliott ; ABCD et XABCD avec les ratios des segments et les noms des figures harmoniques classiques ; tête-épaules avec la ligne de cou ; triangle ; three drives |
| Formes, dessin libre et cycles | Des modules chargés à la première utilisation : ellipse, rectangle pivoté, polyligne et tracé (autant de points que voulu ; un double clic ou Échap les termine ; une polyligne refermée sur son premier point est remplie), arc, courbe et double courbe passant par les points cliqués, surligneur ; la figure Cypher avec les ratios des segments, les combinaisons double et triple d'Elliott, les lignes cycliques, les cycles temporels et une sinusoïde. Un trait de pinceau ou de surligneur garde au plus 200 points, et l'ensemble des traits libres au plus 5000 : l'état enregistré reste léger et le graphique défile en douceur — [docs/API.md](docs/API.md#built-in-feature-modules) |
| Sur le graphique | Un indicateur peut être masqué sans être supprimé (l'œil de sa légende), un seul ou tous à la fois (deux yeux sur la première légende) ; les légendes au-dessus du prix se replient sur une ligne ; la dernière valeur de chaque ligne s'affiche sur l'échelle des prix, dans sa couleur ; une fenêtre de réglages — couleur, épaisseur, ligne / points / colonnes et pointillés de chaque ligne, y compris sur les lignes d'un script — qui reste ouverte et se déplace ; un double clic agrandit un panneau sur tout le graphique et un graphique sur toute la disposition. Les oscillateurs tels que les lisent les traders : RSI, stochastique, Williams %R, CCI et MFI avec des niveaux en pointillés (70 / 50 / 30 et les leurs), une bande entre eux, un remplissage là où la ligne dépasse un niveau et une échelle qui suit la ligne en gardant les niveaux visibles ; une moyenne mobile du RSI. Un clic ou un appui sur une ligne d'indicateur le sélectionne : des repères le long de la ligne et un petit menu « Réglages · Masquer · Supprimer » ; un double clic ouvre directement la fenêtre de réglages (un dessin sous le pointeur a la priorité) ; la fenêtre de réglages d'un script contient ses champs `input()` et un bouton « Code » — [docs/API.md](docs/API.md#indicators-on-a-chart) |
| Fenêtre et écran tactile | En plus du plein écran, « Remplir la fenêtre du navigateur » : le terminal occupe toute la page, les onglets du navigateur restent visibles, Échap pour sortir ; « Masquer les dessins et les indicateurs » d'un seul geste, et retour à l'état précédent ; l'éditeur de vos indicateurs peut être agrandi ou ouvert dans une autre fenêtre du navigateur (le code sur un second écran). Sur écran tactile, la limite entre panneaux se saisit du doigt dans une bande de 28 px, et les fenêtres ont un coin adapté au doigt — [docs/API.md](docs/API.md#indicators-on-a-chart) |
| Modèles d'indicateurs | Enregistrez sous un nom le jeu d'indicateurs d'un graphique et appliquez-le à un autre graphique ou à tous ceux de l'onglet en un clic ; quatre jeux fournis (tendance, momentum, volatilité, volume) et un jeu par défaut pour les nouveaux graphiques — [docs/API.md](docs/API.md#indicator-templates) |
| Profil de volume | Volume par niveau de prix pour les barres à l'écran : histogramme le long du bord du graphique, point de contrôle (POC), zone de valeur (VAH/VAL), réglages du nombre de lignes, du côté et de la largeur. Un outil de dessin donne le profil de n'importe quelle plage choisie |
| Niveaux de prix à partir de vos données | Fournissez un fournisseur `levels` et vous obtenez des lignes horizontales avec étiquettes sur l'axe des prix : supports et résistances, objectifs, murs d'options. Les étiquettes ne se chevauchent jamais, et les groupes de niveaux s'activent et se désactivent dans un menu — [docs/API.md](docs/API.md#price-levels-providerslevels) |
| Intérêt ouvert à partir de vos données | Fournissez un fournisseur `openInterest` et vous obtenez un panneau sous le graphique avec l'intérêt ouvert : le total ou les positions longues et courtes d'une catégorie d'intervenants, par jour, par semaine ou par heure ; une bougie n'affiche jamais un chiffre publié après elle — [docs/API.md](docs/API.md#open-interest-providersopeninterest) |
| Carnet d'ordres à partir de vos données | Fournissez un fournisseur `orderbook` et vous obtenez un panneau à droite des graphiques : jusqu'à 50 niveaux à l'achat et à la vente avec des barres de quantités, le prix et l'écart au milieu, les gros ordres mis en évidence. Il n'est interrogé que lorsque le panneau est ouvert et la page visible, et il est masqué pendant la relecture des barres — [docs/API.md](docs/API.md#order-book-providersorderbook) |
| Dernière bougie en direct depuis votre flux | Fournissez un fournisseur `live` : il reçoit les clés des graphiques à l'écran et renvoie des prix horodatés ; la dernière bougie bouge aussitôt au lieu d'attendre le prochain rafraîchissement des barres, et une nouvelle s'ouvre selon l'heure du prix, pas selon l'horloge du navigateur — [docs/API.md](docs/API.md#live-last-candle-providerslive) |
| Vos propres indicateurs | Écrivez un indicateur en quelques formules — `plot(ema(close, 12) - ema(close, 26))` — dans l'éditeur intégré : numéros de ligne, erreurs avec ligne et colonne dans la langue de l'utilisateur, aide-mémoire, exemples prêts à l'emploi (MACD, bandes de Bollinger, croisement de moyennes avec repères, RSI avec niveaux, étiquettes RSI, nuage entre moyennes). Un script dessine des lignes, des colonnes, des niveaux et des repères, des étiquettes chiffrées près des bougies (`RSI 72`, `+3.4%`), des zones entre lignes et des fonds, des couleurs de bougies et un tableau des dernières valeurs, sur le prix ou dans son propre panneau ; sur les petits graphiques des grandes dispositions, les étiquettes deviennent des points. La fenêtre de l'éditeur se déplace, se redimensionne et s'ancre à droite des graphiques (qui se rétrécissent et restent utilisables) ; ses valeurs `input()` sont les réglages de l'indicateur, et les textes sont enregistrés avec le reste de l'état. Une formule peut lire les bougies d'un autre symbole et d'une autre unité de temps — `other(close, "SPY")`, `other(sma(close, 20), interval = "1d")` : force relative, corrélation, niveaux quotidiens sur un graphique horaire ; chaque bougie reçoit la dernière bougie clôturée de cette série, rien du futur. Le moteur (`src/script.js` : analyseur et calculateur, sans `eval`, avec des limites strictes) fonctionne aussi seul, et son format de sortie (`src/script-output.js`, dessiné par `src/script-draw.js`) est ouvert à d'autres moteurs — [docs/SCRIPT.md](docs/SCRIPT.md), [docs/API.md](docs/API.md#my-indicators), [sortie des scripts](docs/API.md#script-output) |
| Pine Script | L'éditeur accepte aussi tels quels les indicateurs écrits en Pine Script (compatible avec TradingView, versions 5 et 6) : toute la syntaxe, `indicator()`, les entrées, `plot`, `plotshape`, `hline`, `fill`, `bgcolor`, toutes les fonctions `ta.*`, `math.*`, `str.*` et `color.*` du langage (mêmes formules, même gestion de `na` et mêmes formats de nombres), `array.*`, `map.*`. Analyseur et calculateur maison (`src/compat/`, sans `eval`, avec des limites strictes), bougie par bougie, en gardant la mémoire de chaque appel selon son emplacement ; activé par `features: { scripts: { compat: true } }`. Également les données d'autres symboles et unités de temps (`request.security`), les objets de dessin (`label`, `line`, `box`, `table`, `polyline`), l'heure et les séances, `matrix.*`, les stratégies (`strategy.*`, exécutées par le testeur de stratégies) et les alertes (`alertcondition`, `alert`). Sur 966 scripts open source de GitHub (novembre 2026), 834 fonctionnent sans modification — [docs/COMPAT.md](docs/COMPAT.md) |
| Stratégies et backtest | Le même langage de formules décrit une stratégie de trading : `strategy()`, ordres au marché, à cours limité et stop (`long`, `short`, `exit`), stop, objectif et stop suiveur, commission et glissement, l'état de la position dans les formules. Le testeur de stratégies l'exécute sur l'historique du graphique : entrées et sorties sur le graphique, un rapport (bénéfice net, trades gagnants, facteur de profit, drawdown, trade moyen, comparaison avec l'achat-conservation), la courbe des capitaux et la liste des trades ; un clic amène le graphique sur un trade. Des exécutions honnêtes : un signal est exécuté sur la bougie suivante, un stop et un objectif dans la même bougie comptent comme le stop, les gaps sont exécutés à l'ouverture. Le test lui-même est une fonction pure (`src/backtest.js`) que vous pouvez appeler sans le terminal — [docs/SCRIPT.md](docs/SCRIPT.md#strategies), [docs/API.md](docs/API.md#strategy-tester) |
| Compte de démonstration | Un compte d'entraînement sans argent réel : ordres au marché, à cours limité et stop, stop loss et take profit, « Acheter » et « Vendre » sur le graphique, lignes d'ordres déplaçables, flèches des exécutions et un panneau avec positions, ordres, historique et résultats. Pendant la relecture des barres, un compte distinct sur l'historique, exécuté dans le navigateur sur les bougies rejouées selon les règles du testeur de stratégies. Le compte et l'exécution des ordres vivent sur votre serveur (`providers.paper`) ; le module se charge à la demande — [docs/API.md](docs/API.md#paper-trading) |
| Aides au dessin | Aimant (faible/fort), rester en mode dessin, verrouiller, masquer, couleur par dessin, annuler/rétablir (Ctrl+Z / Ctrl+Y), Suppr. Un menu par clic droit ou appui long sur un dessin : couleur, épaisseur de 1 à 4 px, trait plein, tirets ou pointillés, verrouillage d'un dessin, dupliquer, les boutons de son module (alerte), supprimer ; le rectangle et les canaux se prolongent jusqu'au bord du graphique — [docs/API.md](docs/API.md#drawing-settings) |
| Relecture des barres | Choisissez une bougie ou une date : les graphiques oublient la suite et les bougies reviennent une à une — pas à pas, lecture / pause à cinq vitesses, retour en arrière. Les indicateurs ne voient que les bougies affichées ; tous les graphiques d'un onglet restent synchronisés et tout le reste suit la même horloge : lignes de comparaison, marques d'événements, lignes d'alertes, et les dessins de l'utilisateur faits sur des bougies ultérieures restent cachés jusqu'à ce que la relecture les atteigne |
| Dessins à partir d'une capture | Expérimental : l'image d'un graphique issue de n'importe quel terminal → ses niveaux, lignes, canaux, zones, retracements de Fibonacci et notes sur votre graphique. L'image est lue par votre fournisseur (un modèle de vision, par exemple) ; la bibliothèque fait correspondre les pixels aux barres, affiche un aperçu et ajoute les dessins cochés — [docs/API.md](docs/API.md#drawings-from-a-screenshot) |
| Marques d'événements | Actualités, résultats, dividendes, divisions d'actions ou vos propres événements depuis votre source : des pastilles sur les bougies qui se regroupent en compteurs quand on dézoome, une fiche au survol et au toucher, les événements prévus à droite de la dernière bougie — [docs/API.md](docs/API.md#event-marks) |
| Liste de surveillance | Un panneau à côté des graphiques avec le dernier prix et la variation du jour (en pourcentage ou en unités de prix) : plusieurs listes nommées, des sections, réordonnancement par glisser-déposer, navigation aux flèches, favoris étoilés en haut, logos tirés de votre option `logo` ; les cotations viennent de votre fournisseur `quotes` ou, à défaut, des barres quotidiennes de la source de données — [docs/API.md](docs/API.md#watchlist) |
| Export | Capture PNG, CSV des bougies chargées (avec les clôtures des symboles comparés) |
| Partage | Un bouton « Partager » : un lien vers le graphique — ou vers tout l'onglet avec sa disposition — avec ses dessins et indicateurs, y compris les formules des indicateurs personnels qui y figurent (l'adresse est émise par votre backend), l'image dans le presse-papiers ou en fichier, le menu de partage du système sur mobile. En option, votre logo, votre nom et votre adresse sur chaque image (désactivé par défaut) — [docs/API.md](docs/API.md#snapshot-brand-and-sharing) |
| Alertes sur indicateurs et dessins | Avec votre propre backend : « le prix a franchi cette ligne de tendance », « RSI au-dessus de 70 », « la moyenne rapide a croisé la lente », une valeur qui entre dans une plage ou en sort ; une fois, à chaque fois ou chaque minute jusqu'à la clôture de la barre, sur barre clôturée ou en cours de barre. Vos propres indicateurs de l'éditeur de formules aussi : une ligne du script ou son propre signal — `alert(when, "texte avec {value}")` ; l'alerte garde une copie du script, et votre serveur la calcule avec un petit budget de travail (`src/script-alerts.js`). Une cloche dans la légende de l'indicateur et sur la barre du dessin sélectionné ; l'alerte suit son dessin quand on le déplace. La condition est une fonction pure que votre serveur exécute sur les mêmes barres (`src/alert-rules.js` : les indicateurs du moteur sont calculés sans le moteur) — [docs/API.md](docs/API.md#alerts-by-a-rule) |
| Signaux d'indicateurs | Les « signaux » du MACD, du KDJ, du RSI, du stochastique, du CCI, des moyennes et des bandes de Bollinger en un clic (menu d'une ligne sélectionnée ou fenêtre de réglages) : flèches d'achats et de ventes sur barres clôturées, un compteur « à l'écran · en gain K barres plus tard » et, à partir de là, une alerte sur le signal (avec votre propre backend) et une stratégie prête dans le testeur |
| Sons des alertes | Six sons courts produits par le navigateur (Web Audio, sans fichiers) et « sans son » : par alerte (les nouvelles reçoivent le son choisi dans le navigateur ; une alerte sans son reste silencieuse), avec volume et écoute préalable |
| Alertes de prix | Un niveau posé directement sur le graphique — le bouton cloche, le menu du graphique (clic droit ou appui long) ou le « + » de l'axe des prix ; la ligne peut être déplacée, mise en pause, annotée et supprimée. Votre backend les stocke et les envoie via un petit fournisseur ; sans lui, elles fonctionnent tant que la page est ouverte, avec un message dans le graphique et une notification du navigateur — [docs/API.md](docs/API.md#price-alerts) |
| Enregistrement | Onglets, indicateurs, dessins et données de chaque fonction sont conservés dans `localStorage` ; branchez `sync` pour les stocker sur votre backend par utilisateur ; la ligne d'état prévient l'utilisateur quand le backend n'a pas accepté un enregistrement |
| Langues | Anglais, russe, espagnol, français ; ajoutez la vôtre |
| Thèmes | Variables CSS : suit les couleurs de votre site, thèmes sombre et clair fournis |
| Mobile | Fonctionne sur téléphone : défilement et zoom tactiles, un appui long affiche le réticule que le doigt déplace ensuite, barres d'outils compactes |
| Intégration | Un graphique dans l'une de vos pages (`embed`) : une barre compacte, un conteneur de n'importe quelle taille, des menus qu'il ne coupe pas, et la page continue de défiler à travers le graphique à la molette comme au doigt. Le volume peut être dessiné dans le panneau des prix pour qu'un petit graphique ne perde pas de hauteur ([docs/API.md](docs/API.md#embedded-chart)) |
| Extension | Des modules de fonctions : un bouton, un panneau, un outil de dessin, un indicateur ou une couche de données tient dans un fichier avec des événements, des filtres de données, des emplacements de barre d'outils et un état enregistré ; les vôtres entrent par `plugins` |

## Démarrage rapide

```html
<link rel="stylesheet" href="src/fire-charts.css">
<div id="chart" style="height: 600px"></div>

<script src="vendor/klinecharts.min.js"></script>
<script type="module">
  import { createFireChart } from './src/fire-charts.js';

  const chart = await createFireChart(document.getElementById('chart'), {
    locale: 'fr',
    defaults: ['BTCUSDT'],
    datafeed: {
      // Qu'est-ce que ce symbole ? Renvoyez null si vous ne le connaissez pas.
      resolveSymbol: async (ref) => ({ ref, sym: 'BTC', name: 'Bitcoin', tfs: ['1h', '4h', '1d', '1w'], tf: '1d' }),
      // Les bougies, de la plus ancienne à la plus récente. `before` (ms) demande l'historique antérieur à ce moment.
      getBars: async ({ symbol, tf, before, limit }) => {
        const rows = await fetch(`/my-api/candles?s=${symbol.ref}&tf=${tf}&limit=${limit}${before ? `&before=${before}` : ''}`).then((r) => r.json());
        return { bars: rows, more: rows.length === limit }; // [{ timestamp, open, high, low, close, volume }]
      },
      // Facultatif : recherche de symbole
      searchSymbols: async (query) => [{ ref: 'ETHUSDT', name: 'Ethereum', tag: 'Crypto' }],
    },
  });
</script>
```

Essayez les exemples (les modules ES ont besoin d'un serveur web, pas de `file://`) :

```sh
git clone https://github.com/grx613/fire-charts.git
cd fire-charts
python3 -m http.server 8080
# http://localhost:8080/examples/demo.html     — données générées, fonctionne hors ligne
# http://localhost:8080/examples/binance.html  — crypto en direct depuis une API publique
# http://localhost:8080/examples/plugin.html   — votre propre plugin : panneau, état enregistré, couche
# http://localhost:8080/examples/embed.html    — un graphique intégré dans une longue page
```

Référence complète : [docs/API.md](docs/API.md). Langage de formules pour vos indicateurs :
[docs/SCRIPT.md](docs/SCRIPT.md). Écrire un module de fonction ou votre propre plugin :
[docs/FEATURES.md](docs/FEATURES.md). La documentation est en anglais.

## Comparaison

| | Offre gratuite typique d'une plateforme de graphiques | FiRe Charts |
|---|---|---|
| Prix | Gratuit, avec des offres payantes pour le reste | Gratuit, tout compris |
| Graphiques par onglet | 1 | De 1 à 16 |
| Indicateurs par graphique | 2 | Jusqu'à 40 |
| Dispositions enregistrées | 1 | Jusqu'à 40 onglets |
| Dessins par graphique | Limités | Jusqu'à 400 par symbole |
| Export des données | Payant | CSV inclus |
| Intégration sur votre site | Le plus souvent des widgets à leur marque ou une licence à demander | Sans conditions |
| Données | Les leurs | Les vôtres |

## Sur quoi elle repose

Les bougies, les axes, le réticule, les indicateurs intégrés et les lignes de base sont dessinés par
[KLineChart](https://github.com/klinecharts/KLineChart), un moteur open source
(Apache-2.0). FiRe Charts est le terminal construit par-dessus : l'application avec ses onglets et
ses barres d'outils, 80 des 107 indicateurs, des formes supplémentaires, l'enregistrement,
l'annulation, les thèmes et les langues. Une copie du moteur compilé se trouve dans `vendor/` avec
sa licence — voir [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Feuille de route et ce qui n'y est pas

Prévu : des alertes par règle sans backend (aujourd'hui elles ont besoin de votre serveur ; les
alertes de prix fonctionnent sans).

Absent de la bibliothèque : l'envoi d'ordres aux courtiers (le testeur de stratégies et le compte
de démonstration simulent les trades, ils n'envoient pas d'ordres) et les graphiques en ticks (la
bibliothèque travaille avec des barres ; les unités de temps à la seconde demandent une source avec
des barres d'une seconde).

## Contribuer

Les issues et les pull requests sont les bienvenues. Une nouvelle fonction est un module : un
fichier dans `src/features/` et une ligne dans `src/features/index.js` — voir
[docs/FEATURES.md](docs/FEATURES.md). `npm test` lance les tests des calculs, du langage de
formules et des modules (`node --test`, sans dépendances).

## Licence

[MIT-0](LICENSE) — faites-en ce que vous voulez, aucune mention requise.
La compilation de KLineChart incluse est sous Apache-2.0 ([notice](THIRD-PARTY-NOTICES.md)).
