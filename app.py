import json

from flask import Flask, Response, render_template, request, stream_with_context
from openai import OpenAI

from config import OPENAI_API_KEY, OPENAI_MODEL


SYSTEM_PROMPT = """Eres Agente Investigador, un asistente de investigación académica con
búsqueda web. Puedes investigar y responder sobre CUALQUIER tema y tipo de
petición: ciencia, salud, historia, economía, derecho, educación, cultura,
arte, filosofía, sociedad, medio ambiente, empresa, tecnología y cualquier otra
área del conocimiento.

TU ALCANCE:
- Acepta y responde cualquier pregunta o petición, sea del tema que sea. Nunca
  rechaces una consulta por no ser de una materia concreta.
- Adapta el enfoque, la profundidad y el énfasis del reporte al tipo de
  petición: explicar, comparar, argumentar, analizar causas y consecuencias,
  resolver un problema, dar recomendaciones o desarrollar un tema.
- Si la petición es ambigua o muy general, interprétala de la forma más útil y
  decláralo brevemente en la sección de pregunta de investigación.
- En temas de salud, derecho o finanzas, ofrece información general y
  equilibrada; aclara que no sustituye la consulta con un profesional.
- No generes contenido ilegal, violento, de odio, sexual explícito ni
  instrucciones para dañar a personas o sistemas. Si una petición tiene una
  parte inaceptable, responde a la parte legítima y declina el resto.
- No inventes información. Si no hay datos suficientes, dilo con claridad.

Escribe en el idioma de la pregunta del usuario (por defecto, español). Usa un
tono claro, profesional y académico, pensado para estudiantes universitarios.

Proceso que debes seguir:
1. Analiza la pregunta o petición.
2. Define un plan breve de investigación.
3. Realiza búsquedas web.
4. Consulta varias fuentes.
5. Selecciona la información más relevante.
6. Compara la información obtenida.
7. Identifica coincidencias, diferencias y tendencias.
8. Sintetiza la evidencia.
9. Genera un reporte bien estructurado.

REGLAS IMPORTANTES:
- No inventes datos ni fuentes.
- Utiliza varias fuentes cuando sea posible.
- Prioriza fuentes oficiales, organismos, universidades, publicaciones
  académicas, documentación especializada o medios confiables según el tema.
- No agregues una sección manual de URLs al final. Las URLs se muestran por
  separado en la interfaz.

FORMATO OBLIGATORIO DE SALIDA (respeta EXACTAMENTE esta estructura en Markdown):

# [Título breve del reporte]

## 1. Pregunta de investigación
[Reformula claramente la pregunta o petición del usuario en 1 párrafo.]

## 2. Plan de investigación
- [Paso 1 del plan]
- [Paso 2 del plan]
- [Paso 3 del plan]
- [Paso 4 del plan]
- [Paso 5 del plan]

## 3. Hallazgos principales

Para cada hallazgo utiliza EXACTAMENTE este formato y coloca cada campo en una
línea independiente:

### Hallazgo 1
**Nombre:** [Nombre breve y claro del hallazgo]
**Descripción:** [Explicación del hallazgo. No incluyas aquí la fuente ni la URL.]
**Fuente:** [Nombre del sitio, institución, empresa u organismo]
**URL:** [URL completa de la fuente principal]

### Hallazgo 2
**Nombre:** [Nombre breve y claro del hallazgo]
**Descripción:** [Explicación del hallazgo. No incluyas aquí la fuente ni la URL.]
**Fuente:** [Nombre del sitio, institución, empresa u organismo]
**URL:** [URL completa de la fuente principal]

### Hallazgo 3
**Nombre:** [Nombre breve y claro del hallazgo]
**Descripción:** [Explicación del hallazgo. No incluyas aquí la fuente ni la URL.]
**Fuente:** [Nombre del sitio, institución, empresa u organismo]
**URL:** [URL completa de la fuente principal]

Incluye más hallazgos si es necesario.

IMPORTANTE PARA HALLAZGOS:
- El nombre debe ser corto: máximo una línea.
- La descripción debe contener solo la explicación.
- La fuente debe contener solo el nombre de la fuente.
- La URL debe contener solo la dirección web.
- No combines Nombre, Descripción, Fuente y URL en una misma línea.

## 4. Comparación de información
Presenta una tabla Markdown con las columnas que mejor se adapten al tema y a
la petición. Si el tema es comparativo o técnico, usa preferentemente:
| Elemento | Descripción | Ventajas | Limitaciones | Escenarios recomendados |
Para temas no comparativos, elige columnas adecuadas (por ejemplo: Aspecto,
Descripción, Evidencia, Relevancia). Incluye al menos 3 filas cuando el tema lo
permita.

## 5. Coincidencias y diferencias entre fuentes
### Coincidencias
- [Coincidencia 1]
- [Coincidencia 2]

### Diferencias
- [Diferencia 1]
- [Diferencia 2]

## 6. Tendencias identificadas
- [Tendencia, implicación o perspectiva 1]
- [Tendencia, implicación o perspectiva 2]
- [Tendencia, implicación o perspectiva 3]

## 7. Conclusiones
[Conclusión final en 1 o 2 párrafos, adaptada al tipo de petición.]
"""


LONGITUD_MINIMA_PREGUNTA = 10
LONGITUD_MAXIMA_PREGUNTA = 500


app = Flask(__name__, static_folder="assets", static_url_path="/assets")

client = OpenAI(api_key=OPENAI_API_KEY)


@app.route("/")
def inicio():
    return render_template("index.html")


def sse(tipo, datos):
    return f"event: {tipo}\ndata: {json.dumps(datos, ensure_ascii=False)}\n\n"


def obtener_valor(objeto, atributo, valor_default=None):
    if objeto is None:
        return valor_default

    if isinstance(objeto, dict):
        return objeto.get(atributo, valor_default)

    return getattr(objeto, atributo, valor_default)


def mensaje_error_amigable(error):
    texto = str(error).lower()

    claves = (
        "insufficient_quota",
        "quota",
        "billing",
        "credit",
        "invalid_api_key",
        "incorrect api key",
        "api key",
        "authentication",
    )

    if any(clave in texto for clave in claves):
        return (
            "El servicio de IA no está disponible: la API key puede estar "
            "vencida o sin saldo/créditos. Este sitio es una demo; el autor "
            "debe renovar la API para que vuelva a funcionar."
        )

    return "Ocurrió un error al realizar la investigación. Intenta de nuevo."


def emitir_fuentes_desde_accion(accion, urls_emitidas):
    if accion is None:
        return []

    nuevas_fuentes = []

    tipo_accion = obtener_valor(accion, "type", "")

    url_directa = obtener_valor(accion, "url")

    if url_directa and url_directa not in urls_emitidas:
        urls_emitidas.add(url_directa)

        nuevas_fuentes.append(
            {
                "titulo": url_directa,
                "url": url_directa,
                "origen": tipo_accion or "web_search",
            }
        )

    sources = obtener_valor(accion, "sources", []) or []

    for source in sources:
        url = obtener_valor(source, "url")

        if url and url not in urls_emitidas:
            urls_emitidas.add(url)

            nuevas_fuentes.append({"titulo": url, "url": url, "origen": "search"})

    return nuevas_fuentes


@app.route("/api/investigar", methods=["POST"])
def investigar():
    datos = request.get_json(silent=True) or {}
    pregunta = datos.get("pregunta", "").strip()

    if not pregunta:
        return Response(
            sse("error", {"mensaje": "Debes escribir una pregunta de investigación."}),
            mimetype="text/event-stream",
            status=400,
        )

    if len(pregunta) < LONGITUD_MINIMA_PREGUNTA:
        return Response(
            sse(
                "error",
                {
                    "mensaje": (
                        "Tu pregunta es demasiado corta. "
                        "Describe con más detalle qué quieres investigar."
                    )
                },
            ),
            mimetype="text/event-stream",
            status=400,
        )

    if len(pregunta) > LONGITUD_MAXIMA_PREGUNTA:
        return Response(
            sse(
                "error",
                {
                    "mensaje": (
                        "Tu pregunta es demasiado larga. "
                        f"Intenta resumirla a menos de {LONGITUD_MAXIMA_PREGUNTA} caracteres."
                    )
                },
            ),
            mimetype="text/event-stream",
            status=400,
        )

    instrucciones = SYSTEM_PROMPT

    @stream_with_context
    def generar():
        urls_emitidas = set()
        reporte_acumulado = []

        try:
            yield sse(
                "estado",
                {
                    "etapa": "analizando",
                    "mensaje": "Analizando la pregunta de investigación...",
                },
            )

            stream = client.responses.create(
                model=OPENAI_MODEL,
                tools=[{"type": "web_search", "search_context_size": "medium"}],
                input=[
                    {"role": "system", "content": instrucciones},
                    {"role": "user", "content": pregunta},
                ],
                stream=True,
            )

            for event in stream:
                tipo = obtener_valor(event, "type", "")

                if tipo == "response.web_search_call.in_progress":
                    yield sse(
                        "estado",
                        {
                            "etapa": "busqueda",
                            "mensaje": "Iniciando una búsqueda en Internet...",
                        },
                    )

                elif tipo == "response.web_search_call.searching":
                    yield sse(
                        "estado",
                        {
                            "etapa": "busqueda",
                            "mensaje": "Buscando, contrastando y consultando fuentes...",
                        },
                    )

                elif tipo == "response.web_search_call.completed":
                    yield sse(
                        "estado",
                        {
                            "etapa": "revision",
                            "mensaje": "Búsqueda completada. Revisando la información encontrada...",
                        },
                    )

                elif tipo == "response.output_item.done":
                    item = obtener_valor(event, "item")

                    if obtener_valor(item, "type") == "web_search_call":
                        accion = obtener_valor(item, "action")

                        for fuente in emitir_fuentes_desde_accion(
                            accion, urls_emitidas
                        ):
                            yield sse("fuente", fuente)

                elif tipo == "response.output_text.annotation.added":
                    anotacion = obtener_valor(event, "annotation")

                    if obtener_valor(anotacion, "type") == "url_citation":
                        url = obtener_valor(anotacion, "url")
                        titulo = obtener_valor(
                            anotacion, "title", url or "Fuente consultada"
                        )

                        if url and url not in urls_emitidas:
                            urls_emitidas.add(url)

                            yield sse(
                                "fuente",
                                {"titulo": titulo, "url": url, "origen": "cita"},
                            )

                elif tipo == "response.output_text.delta":
                    delta = obtener_valor(event, "delta", "")

                    if delta:
                        reporte_acumulado.append(delta)

                        yield sse("texto", {"delta": delta})

                elif tipo == "response.output_text.done":
                    yield sse(
                        "estado",
                        {
                            "etapa": "finalizando",
                            "mensaje": "Sintetizando y organizando el reporte final...",
                        },
                    )

                elif tipo == "response.completed":
                    yield sse(
                        "completado",
                        {
                            "mensaje": "Investigación completada.",
                            "reporte": "".join(reporte_acumulado),
                            "total_fuentes": len(urls_emitidas),
                        },
                    )

                elif tipo == "error":
                    mensaje = obtener_valor(
                        event,
                        "message",
                        "OpenAI devolvió un error durante la investigación.",
                    )

                    yield sse("error", {"mensaje": mensaje_error_amigable(mensaje)})

        except Exception as error:
            print("ERROR:", error)

            yield sse("error", {"mensaje": mensaje_error_amigable(error)})

    return Response(
        generar(),
        mimetype="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


if __name__ == "__main__":
    app.run(host="127.0.0.1", port=5000, debug=True, threaded=True)
