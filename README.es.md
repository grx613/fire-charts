# FiRe Charts

[English](README.md) · [Русский](README.ru.md) · **Español** · [Français](README.fr.md)

Un terminal de gráficos de trading gratuito para el navegador. Lo añades a tu página, le das
tus datos y obtienes pestañas, varios gráficos en pantalla, 99 herramientas de dibujo y
107 indicadores: lo que las plataformas de gráficos suelen reservar para la suscripción.

![FiRe Charts: cuatro gráficos con indicadores, una lista de seguimiento y la barra de dibujo](docs/img/trading.png)

**[Demo en vivo](https://fire.bothub.chat/es/developers#demo)** — la biblioteca funcionando en tu navegador,
sin instalar nada.

- **Gratis, licencia MIT-0.** Úsala en productos comerciales, modifícala, distribúyela. Sin
  atribución, sin enlace, sin logotipo, sin proceso de aprobación.
- **Tus propios datos.** La fuente de datos son dos funciones pequeñas: `resolveSymbol` y `getBars`.
- **Sin compilación ni dependencias**, aparte del motor del gráfico. Módulos ES normales.
- **Ejecuta Pine Script.** Pega tal cual un indicador o una estrategia escritos en Pine Script
  (compatible con TradingView, versiones 5 y 6): el 86% de los scripts de código abierto que
  probamos funciona sin cambios. También está el lenguaje de fórmulas propio de la biblioteca,
  más sencillo.
- **En producción** en [BotHub FiRe](https://fire.bothub.chat/es/trading), donde mueve la sección
  Trading de acciones, divisas, materias primas y criptomonedas.

## Qué incluye

| | |
|---|---|
| Pestañas | Hasta 40 pestañas, cada una con su propia disposición; se renombran con doble clic y se reordenan arrastrándolas (en pantalla táctil, primero una pulsación larga) |
| Disposiciones | De 1 a 16 gráficos en pantalla: cuadrículas de 1, 2, 3, 4, 6, 8, 9, 12 y 16 y «uno grande y varios pequeños», cada gráfico con su propio símbolo e intervalo. Los gráficos de una pestaña pueden compartir el símbolo, el intervalo, el cursor en cruz y la posición en el tiempo. Dieciséis gráficos siguen siendo ligeros: carga en cola, una sola petición para gráficos iguales, actualizaciones espaciadas y un aspecto compacto para los gráficos pequeños — [docs/API.md](docs/API.md#layouts-and-links) |
| Intervalos | De 1 minuto a 1 mes —lo que ofrezca tu fuente de datos— y personalizados: 45 minutos, 3 horas, 2 días, un trimestre, un año o cualquier otro, que la biblioteca construye a partir de tus intervalos según la sesión de negociación; de segundos, si tu fuente tiene barras de un segundo; una estrella pone cualquier intervalo como botón en la barra o lo quita; el historial se carga al desplazarse a la izquierda |
| Tipos de gráfico | 16: velas, velas huecas, barras, Heikin Ashi, máximo-mínimo, columnas, línea, línea con marcadores, línea escalonada, área, línea base y, con eje propio, Renko, Line Break, Kagi, punto y figura y barras de rango (bloque por ATR o de tamaño fijo) |
| Escalas | Normal, logarítmica y porcentual; la escala de precios se puede invertir (Alt+I) |
| Ventanas y monitores | Un gráfico o la pestaña entera en su propia ventana del navegador (`providers.window`), colocada en el monitor de al lado con el permiso de gestión de ventanas del navegador; grupos de enlace por colores: un símbolo (y, si quieres, el intervalo) abierto en una ventana se abre en las demás de su grupo, y los dibujos son los mismos en todas las ventanas (`BroadcastChannel`). «Un símbolo en cuatro intervalos»: semana, día, 4 horas y el actual en una pestaña nueva, con un botón o Alt+0 |
| Teclado | Escribe una letra y se abre la búsqueda de símbolos; los dígitos fijan el intervalo (`15`, `4h`, `1d`, `1M`), Alt+I invierte la escala de precios, Alt+H / Alt+V trazan líneas en el cursor, Alt+L / Alt+R empiezan una línea de tendencia / un retroceso de Fibonacci, Alt+1…9 eligen la disposición; la chuleta, con `?` |
| Comparación | Hasta 5 símbolos más como líneas en el mismo gráfico; la escala pasa a porcentaje desde la primera vela visible y se recalcula al desplazarse y hacer zoom. Los distintos horarios de negociación y festivos se alinean con las velas del símbolo principal |
| Expresiones | Escribe `SBER/IMOEX`, `SBER-SBERP`, `2*GAZP-LKOH` o `BTC/ETH` en la búsqueda de símbolos: un gráfico de velas del cociente o el diferencial de hasta tres símbolos, construido con sus propias velas de tu fuente de datos; indicadores, dibujos e intervalos funcionan como en cualquier símbolo ([docs/API.md](docs/API.md#expressions)) |
| Indicadores | 107, hasta 40 en un gráfico, en cinco secciones. Tendencia: MA, EMA, WMA, HMA, VWMA, DEMA, TEMA, SMMA, KAMA, ALMA, ZLEMA, T3, McGinley, curva y canal de regresión lineal, cinta de medias móviles, cruce de medias, nube de Ichimoku, SuperTrend, SAR parabólico, Chandelier Exit, Alligator, VWAP (con bandas por sesión, semana o mes, y anclado a una fecha), ADX/DMI, Aroon, Vortex, CHOP (tendencia o rango). Osciladores: RSI, MACD, estocástico, RSI estocástico, KDJ, CCI, Williams %R, Momentum, ROC, TRIX, Awesome y Accelerator, Gator, OsMA, DeMarker, Heikin Ashi RSI (HARSI), PPO, TSI, Ultimate, Chande, Connors RSI, Schaff Trend Cycle, Fisher, Relative Vigor, KST, Coppock, DPO, Elder Ray, Balance of Power, compresión de volatilidad (squeeze). Volumen: OBV, MFI, CMF, A/D, Chaikin, Force Index, Market Facilitation Index (BW MFI), Klinger, oscilador de volumen, volumen relativo, NVI, PVI. Volatilidad: bandas de Bollinger, %B y ancho de banda, canales de Keltner y Donchian, envolventes, envolvente de Nadaraya-Watson (sin repintado), ATR y bandas ATR, volatilidad histórica, Mass Index, Ulcer Index. Niveles: puntos pivote (clásicos, Fibonacci, Camarilla, Woodie), niveles del día / la semana / el mes anterior, niveles de probabilidad de rango ATR, máximo y mínimo de 52 semanas, Fibonacci automático, ZigZag, fractales, sesiones de negociación. Un diálogo con búsqueda, favoritos y la descripción de cada indicador; parámetros con etiquetas y límites. La mitad menos usada se carga bajo demanda — [docs/API.md](docs/API.md#indicators) |
| Herramientas de dibujo | 99: línea de tendencia, rayo, línea extendida, línea informativa, ángulo de tendencia, línea en cruz, flecha, marcador de flecha, líneas, rayos y segmentos horizontales y verticales, línea de precio, canales paralelos y de precio (de punto a punto o extendidos a la derecha y a la izquierda, a elegir), tendencia de regresión, techo/suelo plano, canal disjunto, horquillas (Andrews, Schiff, Schiff modificada, interior) y abanico de horquilla, retroceso, extensión, canal y zonas temporales de Fibonacci, tiempo basado en tendencia, abanico y arcos de resistencia de velocidad, círculos, espiral y cuña, caja, cuadrado, cuadrado fijo y abanico de Gann, rectángulo, círculo, triángulo, elipse, rectángulo girado, polilínea, trazado, arco, curva, curva doble, pincel, rotulador, texto, etiquetas, regla, posición larga y corta, rango de precios, rango de fechas, perfil de volumen de un tramo, ondas de Elliott (con las combinaciones doble y triple), patrones gráficos (con el Cypher), líneas cíclicas, ciclos temporales, línea sinusoidal; notas, globos, comentarios, etiquetas y notas de precio, señales, chinchetas, banderas, marcas de flecha, iconos, emoji y tablas (las notas, textos y tablas pueden fijarse a la pantalla); VWAP anclado y perfil de volumen anclado, previsión, patrón de barras, serie fantasma, sector, rango de fecha y precio — [docs/API.md](docs/API.md#drawing-tools) |
| Posiciones | Posición larga y corta: zonas de objetivo y stop con precio y porcentaje, relación beneficio/riesgo, tamaño de la posición según el capital de la cuenta y el riesgo por operación; el dibujo marca cuál de los dos alcanzó primero el precio |
| Ondas y patrones | Impulso, corrección y triángulo de Elliott; ABCD y XABCD con las proporciones de los tramos y los nombres de los patrones armónicos clásicos; hombro-cabeza-hombro con la línea de cuello; triángulo; tres impulsos (three drives) |
| Formas, dibujo libre y ciclos | Paquetes que se cargan al usarlos por primera vez: elipse, rectángulo girado, polilínea y trazado (cualquier número de puntos; un doble clic o Esc los termina; una polilínea cerrada en su primer punto se rellena), arco, curva y curva doble por los puntos que marques, rotulador; el patrón Cypher con proporciones de los tramos, las combinaciones doble y triple de Elliott, líneas cíclicas, ciclos temporales y una línea sinusoidal. Un trazo de pincel o rotulador guarda como mucho 200 puntos, y todos los trazos libres juntos, como mucho 5000, para que el estado guardado siga siendo pequeño y el gráfico se desplace con fluidez — [docs/API.md](docs/API.md#built-in-feature-modules) |
| En el gráfico | Un indicador se puede ocultar sin quitarlo (el ojo de su leyenda), uno o todos a la vez (dos ojos en la primera leyenda); las leyendas sobre el precio se pliegan en una fila; el último valor de cada línea aparece en la escala de precios con su color; una ventana de ajustes —color, grosor, línea / puntos / columnas y trazo de cada línea, también sobre las líneas de un script— que se queda abierta y se puede mover; un doble clic despliega un panel sobre el gráfico y un gráfico sobre la disposición. Osciladores como los leen los traders: RSI, estocástico, Williams %R, CCI y MFI con niveles discontinuos (70 / 50 / 30 y los propios), una banda entre ellos, relleno donde la línea pasa de un nivel y una escala que sigue la línea con los niveles dentro; una media móvil del RSI. Un clic o un toque en una línea de un indicador lo selecciona: marcas a lo largo de la línea y un pequeño menú «Ajustes · Ocultar · Quitar»; un doble clic abre directamente la ventana de ajustes (manda el dibujo que esté bajo el puntero); la ventana de ajustes de un script tiene sus campos `input()` y un botón «Código» — [docs/API.md](docs/API.md#indicators-on-a-chart) |
| Ventana y pantalla táctil | Además de la pantalla completa, «Llenar la ventana del navegador»: el terminal ocupa toda la página, las pestañas del navegador siguen ahí y se sale con Esc; «Ocultar dibujos e indicadores» con una pulsación y vuelta a como estaba; el editor de tus indicadores se puede ampliar o abrir en otra ventana del navegador (el código en un segundo monitor). En pantalla táctil, el borde entre paneles se coge con el dedo en una franja de 28 px, y las ventanas tienen una esquina para el dedo — [docs/API.md](docs/API.md#indicators-on-a-chart) |
| Plantillas de indicadores | Guarda con un nombre el conjunto de indicadores de un gráfico y ponlo en otro gráfico o en todos los de la pestaña con un clic; cuatro conjuntos incluidos (tendencia, momento, volatilidad, volumen) y un conjunto por defecto para los gráficos nuevos — [docs/API.md](docs/API.md#indicator-templates) |
| Perfil de volumen | Volumen por precio de las barras en pantalla: histograma en el borde del gráfico, punto de control (POC), área de valor (VAH/VAL), ajustes de filas, lado y ancho. Una herramienta de dibujo da el perfil de cualquier tramo que elijas |
| Niveles de precio con tus datos | Pasa un proveedor `levels` y obtendrás líneas horizontales con etiquetas en el eje de precios: soportes y resistencias, objetivos, muros de opciones. Las etiquetas nunca se solapan y los grupos de niveles se activan y desactivan desde un menú — [docs/API.md](docs/API.md#price-levels-providerslevels) |
| Interés abierto con tus datos | Pasa un proveedor `openInterest` y obtendrás un panel bajo el gráfico con el interés abierto: el total o las posiciones largas y cortas de un grupo de operadores, diario, semanal o por horas; una vela nunca muestra una cifra publicada después de ella — [docs/API.md](docs/API.md#open-interest-providersopeninterest) |
| Libro de órdenes con tus datos | Pasa un proveedor `orderbook` y obtendrás un panel a la derecha de los gráficos: hasta 50 niveles de compra y de venta con barras de las cantidades, el precio y el diferencial en el centro y las órdenes grandes destacadas. Solo se consulta mientras el panel está abierto y la página está a la vista, y se oculta durante la repetición de barras — [docs/API.md](docs/API.md#order-book-providersorderbook) |
| Última vela en vivo desde tu flujo | Pasa un proveedor `live`: le llegan las claves de los gráficos en pantalla y devuelve precios con su hora; la última vela se mueve al instante en vez de en la siguiente actualización de barras, y una nueva se abre según la hora del precio, no según el reloj del navegador — [docs/API.md](docs/API.md#live-last-candle-providerslive) |
| Tus propios indicadores | Escribe un indicador con unas pocas fórmulas —`plot(ema(close, 12) - ema(close, 26))`— en el editor integrado: números de línea, errores con línea y columna en el idioma del usuario, una chuleta y ejemplos listos (MACD, bandas de Bollinger, cruce de medias con marcas, RSI con niveles, etiquetas de RSI, nube entre medias). Un script dibuja líneas, columnas, niveles y marcas, etiquetas con números junto a las velas (`RSI 72`, `+3.4%`), áreas entre líneas y fondos, colores de vela y una tabla de últimos valores, sobre el precio o en su propio panel; en los gráficos pequeños de las disposiciones grandes, las etiquetas se convierten en puntos. La ventana del editor se mueve, cambia de tamaño y se acopla a la derecha de los gráficos (que se estrechan y siguen en uso); sus valores `input()` son los ajustes del indicador, y los textos se guardan con el resto del estado. Una fórmula puede leer las velas de otro símbolo y de otro intervalo —`other(close, "SPY")`, `other(sma(close, 20), interval = "1d")`—: fuerza relativa, correlación, niveles diarios en un gráfico horario; cada vela recibe la última vela cerrada de esa serie, nada del futuro. El motor (`src/script.js`: analizador y calculadora, sin `eval`, con límites estrictos) también funciona por separado, y su formato de salida (`src/script-output.js`, que pinta `src/script-draw.js`) está abierto a otros motores — [docs/SCRIPT.md](docs/SCRIPT.md), [docs/API.md](docs/API.md#my-indicators), [salida de los scripts](docs/API.md#script-output) |
| Pine Script | El editor también acepta tal cual indicadores escritos en Pine Script (compatible con TradingView, versiones 5 y 6): toda la sintaxis, `indicator()`, entradas, `plot`, `plotshape`, `hline`, `fill`, `bgcolor`, todas las funciones `ta.*`, `math.*`, `str.*` y `color.*` del lenguaje (las mismas fórmulas, el mismo tratamiento de `na` y los mismos formatos de número), `array.*`, `map.*`. Analizador y calculadora propios (`src/compat/`, sin `eval`, con límites estrictos), vela a vela, guardando la memoria de cada llamada según el lugar de la llamada; se activa con `features: { scripts: { compat: true } }`. También datos de otros símbolos y marcos temporales (`request.security`), objetos de dibujo (`label`, `line`, `box`, `table`, `polyline`), hora y sesiones, `matrix.*`, estrategias (`strategy.*`, que ejecuta el probador de estrategias) y alertas (`alertcondition`, `alert`). De 966 scripts de código abierto de GitHub (noviembre de 2026), 834 funcionan sin cambios — [docs/COMPAT.md](docs/COMPAT.md) |
| Estrategias y backtesting | El mismo lenguaje de fórmulas describe una estrategia de trading: `strategy()`, órdenes a mercado, limitadas y stop (`long`, `short`, `exit`), stop, objetivo y stop dinámico (trailing stop), comisión y deslizamiento, y el estado de la posición dentro de las fórmulas. El probador de estrategias la ejecuta sobre el historial del gráfico: entradas y salidas en el gráfico, un informe (beneficio neto, operaciones ganadoras, factor de beneficio, drawdown, operación media, comparación con comprar y mantener), la curva de capital y la lista de operaciones; un clic lleva el gráfico a una operación. Ejecuciones honestas: una señal se ejecuta en la vela siguiente, un stop y un objetivo dentro de la misma vela cuentan como stop, y los huecos se ejecutan en la apertura. La prueba en sí es una función pura (`src/backtest.js`) que puedes llamar sin el terminal — [docs/SCRIPT.md](docs/SCRIPT.md#strategies), [docs/API.md](docs/API.md#strategy-tester) |
| Cuenta de práctica | Una cuenta de práctica sin dinero real: órdenes a mercado, limitadas y stop, stop loss y take profit, «Comprar» y «Vender» en el gráfico, líneas de órdenes que se pueden arrastrar, flechas de las ejecuciones y un panel con posiciones, órdenes, historial y resultados. En la repetición de barras, una cuenta aparte sobre el historial, ejecutada en el navegador con las velas repetidas según las reglas del probador de estrategias. La cuenta y la ejecución de las órdenes viven en tu servidor (`providers.paper`); el módulo se carga bajo demanda — [docs/API.md](docs/API.md#paper-trading) |
| Ayudas de dibujo | Imán (débil/fuerte), seguir en modo dibujo, bloquear, ocultar, color por dibujo, deshacer/rehacer (Ctrl+Z / Ctrl+Y), Supr. Un menú con clic derecho o pulsación larga sobre un dibujo: color, grosor de 1 a 4 px, línea continua, discontinua o de puntos, bloquear un dibujo, duplicar, los botones de su módulo (alerta), borrar; el rectángulo y los canales se extienden hasta el borde del gráfico — [docs/API.md](docs/API.md#drawing-settings) |
| Repetición de barras | Elige una vela o una fecha: los gráficos olvidan lo que vino después y las velas vuelven una a una —paso a paso, reproducir / pausa a cinco velocidades, paso atrás—. Los indicadores solo ven las velas mostradas; todos los gráficos de una pestaña van sincronizados y todo lo demás sigue el mismo reloj: líneas de comparación, marcas de eventos, líneas de alertas, y los dibujos del usuario hechos sobre velas posteriores permanecen ocultos hasta que la repetición llega a ellas |
| Dibujos a partir de una captura | Experimental: una imagen de un gráfico de cualquier terminal → sus niveles, líneas, canales, zonas, retrocesos de Fibonacci y notas en tu gráfico. La imagen la lee tu proveedor (por ejemplo, un modelo de visión); la biblioteca lleva los píxeles a las barras, muestra una vista previa y añade los dibujos marcados — [docs/API.md](docs/API.md#drawings-from-a-screenshot) |
| Marcas de eventos | Noticias, resultados, dividendos, splits o tus propios eventos desde tu fuente: insignias sobre las velas que se agrupan en contadores al alejar el zoom, una tarjeta al pasar el cursor o tocar, y los eventos previstos a la derecha de la última vela — [docs/API.md](docs/API.md#event-marks) |
| Lista de seguimiento | Un panel junto a los gráficos con el último precio y la variación del día (en porcentaje o en unidades de precio): varias listas con nombre, secciones, reordenar arrastrando, recorrer con las flechas, favoritos con estrella arriba, logotipos de tu opción `logo`; las cotizaciones vienen de tu proveedor `quotes` o, sin él, de las barras diarias de la fuente de datos — [docs/API.md](docs/API.md#watchlist) |
| Exportación | Captura PNG y CSV de las velas cargadas (con los cierres de los símbolos comparados) |
| Compartir | Un botón «Compartir»: un enlace al gráfico —o a la pestaña entera con su disposición— con sus dibujos e indicadores, incluidas las fórmulas de los indicadores propios del usuario que estén en él (la dirección la emite tu backend), la imagen al portapapeles o como archivo y el menú de compartir del sistema en el móvil. Opcionalmente, tu logotipo, nombre y dirección en cada imagen (desactivado por defecto) — [docs/API.md](docs/API.md#snapshot-brand-and-sharing) |
| Alertas por indicadores y dibujos | Con un backend propio: «el precio ha cruzado esta línea de tendencia», «RSI por encima de 70», «la media rápida ha cruzado la lenta», un valor que entra en un rango o sale de él; una vez, cada vez o cada minuto hasta el cierre de la barra, con la barra cerrada o dentro de ella. También tus propios indicadores del editor de fórmulas: una línea del script o su propia señal —`alert(when, "texto con {value}")`—; la alerta guarda una copia del script y tu servidor la calcula con un pequeño presupuesto de trabajo (`src/script-alerts.js`). Una campana en la leyenda del indicador y en la barra del dibujo seleccionado; la alerta sigue a su dibujo cuando se mueve. La condición es una función pura que tu servidor ejecuta sobre las mismas barras (`src/alert-rules.js`: los indicadores del motor se calculan sin el motor) — [docs/API.md](docs/API.md#alerts-by-a-rule) |
| Señales de indicadores | «Señales» de MACD, KDJ, RSI, el estocástico, CCI, las medias y las bandas de Bollinger con un clic (el menú de una línea seleccionada o la ventana de ajustes): flechas de compras y ventas en barras cerradas, un contador «en pantalla · en beneficio K barras después» y, a partir de ahí, una alerta sobre la señal (con un backend propio) y una estrategia lista en el probador |
| Sonidos de las alertas | Seis sonidos cortos generados por el navegador (Web Audio, sin archivos) y «sin sonido»: por alerta (las nuevas reciben el sonido elegido en el navegador; una alerta sin sonido permanece en silencio), con volumen y escucha previa |
| Alertas de precio | Un nivel fijado directamente en el gráfico —el botón de la campana, el menú del gráfico (clic derecho o pulsación larga) o el «+» del eje de precios—; la línea se puede arrastrar, pausar, anotar y quitar. Tu backend las guarda y las entrega mediante un pequeño proveedor; sin él funcionan mientras la página está abierta, con un mensaje en el gráfico y una notificación del navegador — [docs/API.md](docs/API.md#price-alerts) |
| Guardado | Pestañas, indicadores, dibujos y los datos de cada función se guardan en `localStorage`; conecta `sync` para guardarlos en tu backend por usuario; la línea de estado avisa al usuario cuando el backend no ha aceptado un guardado |
| Idiomas | Inglés, ruso, español y francés; puedes añadir el tuyo |
| Temas | Variables CSS: sigue los colores de tu sitio, con tema oscuro y claro de serie |
| Móvil | Funciona en el teléfono: desplazamiento y zoom táctiles; una pulsación larga muestra el cursor en cruz y luego el dedo lo mueve; barras de herramientas compactas |
| Integración | Un gráfico dentro de una página tuya (`embed`): una barra compacta, un contenedor de cualquier tamaño, menús que el contenedor no recorta, y la página sigue desplazándose a través del gráfico con la rueda y con el dedo. El volumen puede dibujarse dentro del panel de precio para que un gráfico pequeño no pierda altura ([docs/API.md](docs/API.md#embedded-chart)) |
| Ampliación | Módulos de funciones: un botón, un panel, una herramienta de dibujo, un indicador o una capa de datos es un archivo con eventos, filtros de datos, huecos en la barra de herramientas y estado guardado; los tuyos entran por `plugins` |

## Inicio rápido

```html
<link rel="stylesheet" href="src/fire-charts.css">
<div id="chart" style="height: 600px"></div>

<script src="vendor/klinecharts.min.js"></script>
<script type="module">
  import { createFireChart } from './src/fire-charts.js';

  const chart = await createFireChart(document.getElementById('chart'), {
    locale: 'es',
    defaults: ['BTCUSDT'],
    datafeed: {
      // ¿Qué es este símbolo? Devuelve null si no lo conoces.
      resolveSymbol: async (ref) => ({ ref, sym: 'BTC', name: 'Bitcoin', tfs: ['1h', '4h', '1d', '1w'], tf: '1d' }),
      // Velas, de la más antigua a la más reciente. `before` (ms) pide historial anterior a ese momento.
      getBars: async ({ symbol, tf, before, limit }) => {
        const rows = await fetch(`/my-api/candles?s=${symbol.ref}&tf=${tf}&limit=${limit}${before ? `&before=${before}` : ''}`).then((r) => r.json());
        return { bars: rows, more: rows.length === limit }; // [{ timestamp, open, high, low, close, volume }]
      },
      // Opcional: búsqueda de símbolos
      searchSymbols: async (query) => [{ ref: 'ETHUSDT', name: 'Ethereum', tag: 'Crypto' }],
    },
  });
</script>
```

Prueba los ejemplos (los módulos ES necesitan un servidor web, no `file://`):

```sh
git clone https://github.com/grx613/fire-charts.git
cd fire-charts
python3 -m http.server 8080
# http://localhost:8080/examples/demo.html     — datos generados, funciona sin conexión
# http://localhost:8080/examples/binance.html  — cripto en vivo desde una API pública
# http://localhost:8080/examples/plugin.html   — un plugin propio: panel, estado guardado, capa
# http://localhost:8080/examples/embed.html    — un gráfico integrado en una página larga
```

Referencia completa: [docs/API.md](docs/API.md). Lenguaje de fórmulas para indicadores propios:
[docs/SCRIPT.md](docs/SCRIPT.md). Cómo escribir un módulo de función o un plugin propio:
[docs/FEATURES.md](docs/FEATURES.md). La documentación está en inglés.

## Comparación

| | Plan gratuito típico de una plataforma de gráficos | FiRe Charts |
|---|---|---|
| Precio | Gratis, con planes de pago para el resto | Gratis, todo incluido |
| Gráficos por pestaña | 1 | De 1 a 16 |
| Indicadores por gráfico | 2 | Hasta 40 |
| Disposiciones guardadas | 1 | Hasta 40 pestañas |
| Dibujos por gráfico | Limitados | Hasta 400 por símbolo |
| Exportación de datos | De pago | CSV incluido |
| Integración en tu sitio | Normalmente widgets con su marca o una licencia que hay que solicitar | Sin condiciones |
| Datos | Los suyos | Los tuyos |

## En qué se basa

Las velas, los ejes, el cursor en cruz, los indicadores integrados y las líneas básicas los dibuja
[KLineChart](https://github.com/klinecharts/KLineChart), un motor de código abierto
(Apache-2.0). FiRe Charts es el terminal construido encima: la aplicación con pestañas y
barras de herramientas, 80 de los 107 indicadores, formas adicionales, guardado, deshacer,
temas e idiomas. En `vendor/` hay una copia de la compilación del motor con su licencia; consulta
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Planes y lo que no incluye

Previsto: alertas por regla sin backend (hoy necesitan tu servidor; las alertas de precio
funcionan sin él).

No está en la biblioteca: el envío de órdenes a brókeres (el probador de estrategias y la cuenta
de práctica simulan las operaciones, no envían órdenes) ni los gráficos de ticks (la biblioteca
trabaja con barras; los intervalos de segundos necesitan una fuente con barras de un segundo).

## Cómo contribuir

Las issues y los pull requests son bienvenidos. Una capacidad nueva es un módulo de función: un
archivo en `src/features/` y una línea en `src/features/index.js`; consulta
[docs/FEATURES.md](docs/FEATURES.md). `npm test` ejecuta las pruebas de cálculos, del lenguaje
de fórmulas y de los módulos (`node --test`, sin dependencias).

## Licencia

[MIT-0](LICENSE): haz lo que quieras, sin necesidad de atribución.
La compilación de KLineChart incluida es Apache-2.0 ([aviso](THIRD-PARTY-NOTICES.md)).
