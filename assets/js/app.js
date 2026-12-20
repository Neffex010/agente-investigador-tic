const btnInvestigar = document.getElementById("btnInvestigar");
const pregunta = document.getElementById("pregunta");

const actividad = document.getElementById("actividad");
const estadoActual = document.getElementById("estadoActual");
const previewContent = document.getElementById("previewContent");

const fuentesEnVivo = document.getElementById("fuentesEnVivo");
const fuentesFinales = document.getElementById("fuentesFinales");
const contadorFuentes = document.getElementById("contadorFuentes");
const contadorFuentesFinal = document.getElementById("contadorFuentesFinal");

const resultado = document.getElementById("resultado");
const reporte = document.getElementById("reporte");
const error = document.getElementById("error");

let fuentesConsultadas = [];
let reporteCompleto = "";

let temporizadorInvestigacion = null;
let segundosTranscurridos = 0;
let ultimaPreguntaEnviada = "";


btnInvestigar.addEventListener("click", investigar);


async function investigar() {
    const textoPregunta = pregunta.value.trim();

    if (!textoPregunta) {
        mostrarError("Escribe una pregunta de investigación.");
        return;
    }

    ultimaPreguntaEnviada = textoPregunta;

    prepararInterfaz();

    let respuesta = null;
    try {
        respuesta = await fetch(
            "/api/investigar",
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    pregunta: textoPregunta
                })
            }
        );

        // Si el status es distinto de 400 (que ya se maneja vía SSE),
        // mostramos un mensaje específico según el código HTTP.
        if (!respuesta.ok && respuesta.status !== 400) {
            mostrarError(mensajeSegunError(null, respuesta));
            return;
        }

        if (!respuesta.body) {
            throw new Error(
                "El navegador no pudo abrir el flujo de datos."
            );
        }

        await procesarStream(respuesta);

    } catch (err) {
        mostrarError(mensajeSegunError(err, respuesta));
    } finally {
        btnInvestigar.disabled = false;
    }
}


async function procesarStream(respuesta) {
    const reader = respuesta.body.getReader();
    const decoder = new TextDecoder("utf-8");

    let buffer = "";

    while (true) {
        const { value, done } = await reader.read();

        if (done) {
            break;
        }

        buffer += decoder.decode(value, { stream: true });

        const bloques = buffer.split("\n\n");
        buffer = bloques.pop();

        for (const bloque of bloques) {
            if (!bloque.trim()) {
                continue;
            }

            procesarEventoSSE(bloque);
        }
    }

    if (buffer.trim()) {
        procesarEventoSSE(buffer);
    }
}


function procesarEventoSSE(bloque) {
    const lineas = bloque.split("\n");

    let tipo = "message";
    let data = "";

    lineas.forEach(linea => {
        if (linea.startsWith("event:")) {
            tipo = linea.substring(6).trim();
        }

        if (linea.startsWith("data:")) {
            data += linea.substring(5).trim();
        }
    });

    if (!data) {
        return;
    }

    let contenido;

    try {
        contenido = JSON.parse(data);
    } catch {
        return;
    }

    if (tipo === "estado") {
        actualizarEstado(
            contenido.etapa,
            contenido.mensaje
        );
    }

    if (tipo === "fuente") {
        agregarFuente(contenido);
    }

    if (tipo === "texto") {
        reporteCompleto += contenido.delta;
        actualizarPreview(reporteCompleto);
    }

    if (tipo === "completado") {
        reporteCompleto = contenido.reporte || reporteCompleto;

        actualizarEstado(
            "finalizando",
            contenido.mensaje || "Investigación completada."
        );

        finalizarFlujo();
    }

    if (tipo === "error") {
        const mensaje = contenido.detalle
            ? `${contenido.mensaje} ${contenido.detalle}`
            : contenido.mensaje;

        mostrarError(mensaje);
    }
}


function prepararInterfaz() {
    iniciarTemporizador();

    fuentesConsultadas = [];
    reporteCompleto = "";

    error.classList.add("d-none");
    resultado.classList.add("d-none");
    actividad.classList.remove("d-none");

    const panelFlotante = document.getElementById("accionesFlotantes");

    if (panelFlotante) {
        panelFlotante.classList.add("d-none");
    }

    // El panel de actividad debe quedar visible de inmediato:
    // la investigacion puede tardar 40-60 s y sin esto el usuario
    // solo ve el boton deshabilitado y parece que la app se colgo.
    requestAnimationFrame(() => {
        actividad.scrollIntoView({
            behavior: "smooth",
            block: "start"
        });
    });

    fuentesEnVivo.innerHTML = `
        <div id="sinFuentes" class="empty-sources">
            Las fuentes aparecerán aquí conforme el agente vaya consultándolas.
        </div>
    `;

    fuentesFinales.innerHTML = "";
    reporte.innerHTML = "";

    contadorFuentes.textContent = "0";
    contadorFuentesFinal.textContent = "0";

    previewContent.textContent =
        "El borrador aparecerá aquí mientras el agente redacta.";

    actualizarEstado(
        "analizando",
        "Analizando la pregunta de investigación..."
    );

    btnInvestigar.disabled = true;
}


function actualizarEstado(etapa, mensaje) {
    estadoActual.textContent = mensaje;

    const pasos = Array.from(
        document.querySelectorAll(".process-step")
    );

    const orden = [
        "analizando",
        "busqueda",
        "revision",
        "finalizando"
    ];

    const indiceActual = orden.indexOf(etapa);

    pasos.forEach(paso => {
        const indicePaso = orden.indexOf(
            paso.dataset.etapa
        );

        paso.classList.remove("active", "complete");

        if (indicePaso < indiceActual) {
            paso.classList.add("complete");
        }

        if (indicePaso === indiceActual) {
            paso.classList.add("active");
        }
    });
}


function actualizarPreview(texto) {
    const preview = limpiarMarkdownBasico(texto).trim();

    if (!preview) {
        return;
    }

    const resumen = preview.length > 1800
        ? preview.slice(0, 1800) + "…"
        : preview;

    previewContent.textContent = resumen;
    previewContent.scrollTop = previewContent.scrollHeight;
}


function agregarFuente(fuente) {
    if (!fuente.url) {
        return;
    }

    const existe = fuentesConsultadas.some(
        item => item.url === fuente.url
    );

    if (existe) {
        return;
    }

    fuentesConsultadas.push(fuente);

    const placeholder =
        document.getElementById("sinFuentes");

    if (placeholder) {
        placeholder.remove();
    }

    const dominio = obtenerDominio(fuente.url);
    const titulo = fuente.titulo &&
        fuente.titulo !== fuente.url
            ? fuente.titulo
            : dominio;

    const elemento = document.createElement("article");
    elemento.className = "live-source-card";

    elemento.innerHTML = `
        <div class="source-icon">
            <i class="bi bi-link-45deg"></i>
        </div>

        <div>
            <a
                class="source-title"
                href="${escaparAtributo(fuente.url)}"
                target="_blank"
                rel="noopener noreferrer"
            >
                ${escaparHTML(titulo)}
            </a>

            <div class="source-domain">
                ${escaparHTML(dominio)}
            </div>
        </div>
    `;

    fuentesEnVivo.appendChild(elemento);
    fuentesEnVivo.scrollTop = fuentesEnVivo.scrollHeight;
    actualizarContadores();
}


function actualizarContadores() {
    const total = fuentesConsultadas.length;
    contadorFuentes.textContent = String(total);
    contadorFuentesFinal.textContent = String(total);
}


function finalizarFlujo() {
    detenerTemporizador();

    const pasos = document.querySelectorAll(".process-step");

    pasos.forEach(paso => {
        paso.classList.remove("active");
        paso.classList.add("complete");
    });

    estadoActual.innerHTML = `
        <i class="bi bi-check-circle-fill text-success me-2"></i>
        Investigación completada.
    `;

    renderizarReporteFinal(reporteCompleto);
    renderizarFuentesFinales();

    resultado.classList.remove("d-none");
    resultado.scrollIntoView({
        behavior: "smooth",
        block: "start"
    });

    // Mostrar los accesos rapidos para volver al composer o subir.
    const accionesFlotantes = document.getElementById("accionesFlotantes");

    if (accionesFlotantes) {
        accionesFlotantes.classList.remove("d-none");
    }

    if (
        typeof reporteCompleto === "string" && reporteCompleto &&
        typeof ultimaPreguntaEnviada === "string" && ultimaPreguntaEnviada
    ) {
        guardarEnHistorial(ultimaPreguntaEnviada, reporteCompleto);
    }
}


function renderizarReporteFinal(markdown) {
    reporteCompleto = markdown;

    const accionesReporte = document.getElementById("accionesReporte");
    const parsed = parseStructuredMarkdown(markdown);

    let html = `
        <section class="report-hero">
            <div class="eyebrow text-white-50 mb-2">
                REPORTE FINAL
            </div>
            <div class="report-title">
                ${escaparHTML(parsed.title || "Reporte de investigación")}
            </div>
            <div class="report-lead">
                ${escaparHTML(extraerResumen(parsed.sections["1. Pregunta de investigación"] || ""))}
            </div>
        </section>
    `;

    const preguntaBody = parsed.sections["1. Pregunta de investigación"] || "";
    html += `
        <section class="report-grid-1">
            ${renderCard("bi-question-circle", "Pregunta de investigación", markdownToBasicHtml(preguntaBody))}
        </section>
    `;

    const planBody = parsed.sections["2. Plan de investigación"] || "";
    html += `
        <section class="report-grid-1">
            ${renderPlanCard(planBody)}
        </section>
    `;

    const hallazgosBody = parsed.sections["3. Hallazgos principales"] || "";
    html += `
        <section class="report-grid-1">
            ${renderFindingsCard(hallazgosBody)}
        </section>
    `;

    const comparacionBody = parsed.sections["4. Comparación de información"] || "";
    html += `
        <section class="report-grid-1">
            ${renderComparisonCard(comparacionBody)}
        </section>
    `;

    const coincidenciasBody = parsed.sections["5. Coincidencias y diferencias entre fuentes"] || "";
    const tendenciasBody = parsed.sections["6. Tendencias identificadas"] || "";
    html += `
        <section class="report-grid-2">
            ${renderCoincidenciasCard(coincidenciasBody)}
            ${renderTrendsCard(tendenciasBody)}
        </section>
    `;

    const conclusionesBody = parsed.sections["7. Conclusiones"] || "";
    html += `
        <section class="report-grid-1">
            ${renderCard("bi-patch-check", "Conclusiones", markdownToBasicHtml(conclusionesBody))}
        </section>
    `;

    reporte.innerHTML = html;

    if (accionesReporte) {
        accionesReporte.classList.remove("d-none");
    }
}


function renderCard(icono, titulo, bodyHtml) {
    return `
        <article class="report-card">
            <div class="report-card-header">
                <div class="report-card-icon">
                    <i class="bi ${icono}"></i>
                </div>

                <h3>${escaparHTML(titulo)}</h3>
            </div>

            <div class="report-card-body">
                ${bodyHtml || '<p class="mb-0 text-secondary">Sin contenido.</p>'}
            </div>
        </article>
    `;
}


function renderPlanCard(body) {
    const bullets = extractBullets(body);

    let contenido = "";

    if (bullets.length) {
        contenido = `
            <div class="plan-grid">
                ${bullets.map((item, index) => `
                    <div class="plan-step">
                        <div class="plan-number">${index + 1}</div>
                        <p>${escaparHTML(item)}</p>
                    </div>
                `).join("")}
            </div>
        `;
    } else {
        contenido = markdownToBasicHtml(body);
    }

    return renderCard(
        "bi-diagram-3",
        "Plan de investigación",
        contenido
    );
}


function renderFindingsCard(body) {
    const hallazgos = parseHallazgos(body);

    let contenido = "";

    if (hallazgos.length) {
        contenido = `
            <div class="findings-showcase">
                ${hallazgos.map((hallazgo, index) => {
                    const url = normalizarUrl(hallazgo.url);
                    const dominio = url ? obtenerDominio(url) : "";
                    const nombreFuente =
                        hallazgo.fuente ||
                        dominio ||
                        "Fuente consultada";

                    return `
                        <article class="finding-item">

                            <div class="finding-index">
                                ${String(index + 1).padStart(2, "0")}
                            </div>

                            <div class="finding-main">

                                <div class="finding-top">

                                    <div class="finding-heading">
                                        <span class="finding-eyebrow">
                                            HALLAZGO
                                        </span>

                                        <h4 class="finding-name">
                                            ${escaparHTML(hallazgo.nombre || `Hallazgo ${index + 1}`)}
                                        </h4>
                                    </div>

                                    <div class="finding-status">
                                        <i class="bi bi-check2-circle"></i>
                                        Evidencia encontrada
                                    </div>

                                </div>

                                ${hallazgo.descripcion ? `
                                <div class="finding-description-box">
                                    <div class="finding-section-label">
                                        <i class="bi bi-card-text me-2"></i>
                                        Descripción
                                    </div>

                                    <p class="finding-description-text">
                                        ${escaparHTML(hallazgo.descripcion)}
                                    </p>
                                </div>
                                ` : ""}

                                <div class="finding-source-panel">

                                    <div class="finding-source-icon">
                                        <i class="bi bi-globe2"></i>
                                    </div>

                                    <div class="finding-source-info">
                                        <div class="finding-section-label">
                                            Fuente consultada
                                        </div>

                                        <div class="finding-source-name">
                                            ${escaparHTML(nombreFuente)}
                                        </div>

                                        ${dominio ? `
                                            <div class="finding-source-domain">
                                                ${escaparHTML(dominio)}
                                            </div>
                                        ` : ""}
                                    </div>

                                    ${url ? `
                                        <a
                                            class="finding-source-button"
                                            href="${escaparAtributo(url)}"
                                            target="_blank"
                                            rel="noopener noreferrer"
                                        >
                                            Abrir fuente
                                            <i class="bi bi-box-arrow-up-right ms-2"></i>
                                        </a>
                                    ` : `
                                        <span class="finding-source-button disabled">
                                            URL no disponible
                                        </span>
                                    `}

                                </div>

                            </div>

                        </article>
                    `;
                }).join("")}
            </div>
        `;
    } else {
        contenido = `
            <div class="finding-fallback">
                ${markdownToBasicHtml(body)}
            </div>
        `;
    }

    return renderCard(
        "bi-stars",
        "Hallazgos principales",
        contenido
    );
}


function renderComparisonCard(body) {
    const table = parseMarkdownTable(body);

    let contenido = "";

    if (table && table.headers.length && table.rows.length) {
        contenido = `
            <div class="compare-table-wrap">
                <table class="compare-table">
                    <thead>
                        <tr>
                            ${table.headers.map(h => `<th>${escaparHTML(h)}</th>`).join("")}
                        </tr>
                    </thead>

                    <tbody>
                        ${table.rows.map(row => `
                            <tr>
                                ${row.map(cell => `<td>${escaparHTML(cell)}</td>`).join("")}
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>

            <p class="tabla-scroll-hint">
                <i class="bi bi-arrow-left-right me-1"></i>
                Desliza horizontalmente para ver todas las columnas
            </p>
        `;
    } else {
        contenido = markdownToBasicHtml(body);
    }

    return renderCard(
        "bi-table",
        "Comparación de información",
        contenido
    );
}


function renderCoincidenciasCard(body) {
    const bloques = parseSubsections(body);
    const coincidencias = extractBullets(
        bloques["Coincidencias"] || ""
    );
    const diferencias = extractBullets(
        bloques["Diferencias"] || ""
    );

    const contenido = `
        <div class="dual-lists">
            <div class="list-panel">
                <h4>
                    <i class="bi bi-check2-circle me-2 text-success"></i>
                    Coincidencias
                </h4>

                ${coincidencias.length
                    ? `<ul>${coincidencias.map(item => `<li>${escaparHTML(item)}</li>`).join("")}</ul>`
                    : "<p class='mb-0 text-secondary'>Sin datos disponibles.</p>"
                }
            </div>

            <div class="list-panel differences">
                <h4>
                    <i class="bi bi-arrow-left-right me-2 text-primary"></i>
                    Diferencias
                </h4>

                ${diferencias.length
                    ? `<ul>${diferencias.map(item => `<li>${escaparHTML(item)}</li>`).join("")}</ul>`
                    : "<p class='mb-0 text-secondary'>Sin datos disponibles.</p>"
                }
            </div>
        </div>
    `;

    return renderCard(
        "bi-shuffle",
        "Coincidencias y diferencias entre fuentes",
        contenido
    );
}


function renderTrendsCard(body) {
    const bullets = extractBullets(body);

    const contenido = bullets.length
        ? `<ul class="trend-list">${bullets.map(item => `<li>${escaparHTML(item)}</li>`).join("")}</ul>`
        : markdownToBasicHtml(body);

    return renderCard(
        "bi-graph-up-arrow",
        "Tendencias identificadas",
        contenido
    );
}


function renderizarFuentesFinales() {
    fuentesFinales.innerHTML = "";

    if (fuentesConsultadas.length === 0) {
        fuentesFinales.innerHTML = `
            <div class="col-12">
                <div class="alert alert-light mb-0">
                    No se recibieron URLs de fuentes para mostrar.
                </div>
            </div>
        `;
        return;
    }

    fuentesConsultadas.forEach((fuente, indice) => {
        const dominio = obtenerDominio(fuente.url);
        const titulo = fuente.titulo && fuente.titulo !== fuente.url
            ? fuente.titulo
            : dominio;

        const columna = document.createElement("div");
        columna.className = "col-md-6 col-xl-4";

        columna.innerHTML = `
            <div class="source-ref-card">
                <div class="d-flex align-items-start gap-3">
                    <span class="counter-pill">${indice + 1}</span>

                    <div class="min-w-0">
                        <a
                            class="source-ref-link"
                            href="${escaparAtributo(fuente.url)}"
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            ${escaparHTML(titulo)}
                        </a>

                        <div class="source-ref-url">
                            ${escaparHTML(fuente.url)}
                        </div>
                    </div>
                </div>
            </div>
        `;

        fuentesFinales.appendChild(columna);
    });
}


function parseStructuredMarkdown(markdown) {
    const text = markdown.replace(/\r/g, "").trim();
    const lines = text.split("\n");

    let title = "Reporte de investigación";
    const sections = {};

    let currentSection = null;

    for (const rawLine of lines) {
        const line = rawLine.trimEnd();

        if (!line.trim()) {
            if (currentSection) {
                sections[currentSection] += "\n";
            }
            continue;
        }

        const titleMatch = line.match(/^#\s+(.*)$/);
        if (titleMatch) {
            title = titleMatch[1].trim();
            continue;
        }

        const sectionMatch = line.match(/^##\s+(.*)$/);
        if (sectionMatch) {
            currentSection = sectionMatch[1].trim();
            sections[currentSection] = "";
            continue;
        }

        if (currentSection) {
            sections[currentSection] += (sections[currentSection] ? "\n" : "") + line;
        }
    }

    return { title, sections };
}


function parseHallazgos(text) {
    const hallazgos = [];

    const bloques = text
        .split(/(?=^###\s+Hallazgo\s+\d+)/gmi)
        .map(bloque => bloque.trim())
        .filter(Boolean);

    for (const bloque of bloques) {

        const encabezadoMatch = bloque.match(
            /^###\s+Hallazgo\s+\d+(?:\s*:\s*(.+))?\s*$/mi
        );

        if (!encabezadoMatch) {
            continue;
        }

        const nombreDesdeEncabezado =
            (encabezadoMatch[1] || "").trim();

        const nombre =
            extraerCampoHallazgo(bloque, "Nombre", ["Descripción", "Fuente", "URL"]) ||
            nombreDesdeEncabezado ||
            "Hallazgo";

        const descripcion =
            extraerCampoHallazgo(
                bloque,
                "Descripción",
                ["Fuente", "URL"]
            );

        let fuente =
            extraerCampoHallazgo(
                bloque,
                "Fuente",
                ["URL"]
            );

        let url =
            extraerCampoHallazgo(
                bloque,
                "URL"
            );

        const enlaceFuente = extraerEnlaceMarkdown(fuente);

        if (enlaceFuente.url && !url) {
            url = enlaceFuente.url;
        }

        if (enlaceFuente.markdown) {
            fuente = limpiarTextoFuente(
                fuente.replace(enlaceFuente.markdown, "")
            );
        } else {
            fuente = limpiarTextoFuente(fuente);
        }

        if (!url) {
            const urlMatch = bloque.match(
                /https?:\/\/[^\s)\]]+/i
            );

            if (urlMatch) {
                url = urlMatch[0];
            }
        }

        url = normalizarUrl(url);

        hallazgos.push({
            nombre: limpiarMarkdownTexto(nombre),
            descripcion: limpiarMarkdownTexto(descripcion),
            fuente: limpiarMarkdownTexto(fuente),
            url
        });
    }

    return hallazgos;
}


function extraerCampoHallazgo(bloque, campo, siguientes = []) {
    const campos = [campo, ...siguientes];

    const inicio = new RegExp(
        `\\*\\*${escaparRegex(campo)}:\\*\\*\\s*`,
        "i"
    );

    const matchInicio = bloque.match(inicio);

    if (!matchInicio) {
        return "";
    }

    const start =
        matchInicio.index + matchInicio[0].length;

    let end = bloque.length;

    for (const siguiente of siguientes) {
        const resto = bloque.slice(start);

        const matchSiguiente = resto.match(
            new RegExp(
                `\\n\\s*\\*\\*${escaparRegex(siguiente)}:\\*\\*`,
                "i"
            )
        );

        if (
            matchSiguiente &&
            start + matchSiguiente.index < end
        ) {
            end = start + matchSiguiente.index;
        }
    }

    return bloque.slice(start, end).trim();
}


function escaparRegex(texto) {
    return String(texto).replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
    );
}


function extraerEnlaceMarkdown(texto) {
    if (!texto) {
        return {
            markdown: "",
            texto: "",
            url: ""
        };
    }

    const match = texto.match(
        /\[([^\]]+)\]\((https?:\/\/[^)]+)\)/
    );

    if (!match) {
        return {
            markdown: "",
            texto: "",
            url: ""
        };
    }

    return {
        markdown: match[0],
        texto: match[1].trim(),
        url: match[2].trim()
    };
}


function limpiarTextoFuente(texto) {
    return String(texto || "")
        .replace(/\(\s*\)/g, "")
        .replace(/\s{2,}/g, " ")
        .replace(/^[;,:.\s]+|[;,:.\s]+$/g, "")
        .trim();
}


function limpiarMarkdownTexto(texto) {
    return String(texto || "")
        .replace(/\*\*/g, "")
        .replace(/^[-*•]\s+/gm, "")
        .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1")
        .replace(/\s+/g, " ")
        .trim();
}


function normalizarUrl(valor) {
    if (!valor) {
        return "";
    }

    let texto = String(valor).trim();

    const markdown = texto.match(
        /\[[^\]]*\]\((https?:\/\/[^)]+)\)/
    );

    if (markdown) {
        texto = markdown[1];
    }

    const directa = texto.match(
        /https?:\/\/[^\s)\]]+/i
    );

    if (!directa) {
        return "";
    }

    return directa[0]
        .replace(/[.,;]+$/, "")
        .trim();
}


function parseMarkdownTable(text) {
    const lines = text
        .split("\n")
        .map(line => line.trim())
        .filter(line => line.startsWith("|"));

    if (lines.length < 3) {
        return null;
    }

    const headers = splitTableRow(lines[0]);
    const separator = splitTableRow(lines[1]);

    if (!headers.length || !separator.length) {
        return null;
    }

    const rows = lines.slice(2)
        .map(splitTableRow)
        .filter(row => row.length);

    return { headers, rows };
}


function splitTableRow(row) {
    return row
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map(cell => cell.trim())
        .filter(cell => cell.length > 0);
}


function parseSubsections(text) {
    const result = {};
    const regex = /^###\s+(.*)$/gm;

    let matches = [];
    let match;

    while ((match = regex.exec(text)) !== null) {
        matches.push({
            title: match[1].trim(),
            index: match.index,
            end: regex.lastIndex
        });
    }

    if (!matches.length) {
        return result;
    }

    matches.forEach((item, index) => {
        const start = item.end;
        const end = index + 1 < matches.length
            ? matches[index + 1].index
            : text.length;

        result[item.title] = text.slice(start, end).trim();
    });

    return result;
}


function extractBullets(text) {
    return text
        .split("\n")
        .map(line => line.trim())
        .filter(line => /^[-*•]\s+/.test(line))
        .map(line => line.replace(/^[-*•]\s+/, "").trim());
}


function markdownToBasicHtml(text) {
    if (!text || !text.trim()) {
        return '<p class="mb-0 text-secondary">Sin contenido.</p>';
    }

    const lines = text.split("\n");
    let html = "";
    let inList = false;

    for (let raw of lines) {
        const line = raw.trim();

        if (!line) {
            if (inList) {
                html += "</ul>";
                inList = false;
            }
            continue;
        }

        if (/^[-*•]\s+/.test(line)) {
            if (!inList) {
                html += "<ul>";
                inList = true;
            }

            html += `<li>${formatInlineMarkdown(line.replace(/^[-*•]\s+/, ""))}</li>`;
        } else {
            if (inList) {
                html += "</ul>";
                inList = false;
            }

            html += `<p>${formatInlineMarkdown(line)}</p>`;
        }
    }

    if (inList) {
        html += "</ul>";
    }

    return html;
}


function formatInlineMarkdown(text) {
    return escaparHTML(text)
        .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}


function limpiarMarkdownBasico(text) {
    return text
        .replace(/^#{1,6}\s+/gm, "")
        .replace(/\*\*/g, "")
        .replace(/\|/g, " | ");
}


function extraerResumen(texto) {
    const clean = limpiarMarkdownBasico(texto).replace(/\s+/g, " ").trim();

    if (!clean) {
        return "Resumen generado a partir de las fuentes consultadas.";
    }

    return clean.length > 240
        ? clean.slice(0, 240) + "…"
        : clean;
}


function obtenerDominio(url) {
    try {
        return new URL(url).hostname.replace(/^www\./, "");
    } catch {
        return url;
    }
}


function mostrarError(mensaje) {
    const contenedorMensaje = document.getElementById("errorMensaje");

    let texto = mensaje || "Ocurrió un error.";

    if (
        !texto.toLowerCase().includes("es una demo") &&
        esErrorDeApiSinSaldo(texto)
    ) {
        texto =
            "El servicio de IA no está disponible: la API key puede estar " +
            "vencida o sin saldo/créditos. Este sitio es una demo, así que el " +
            "autor debe renovar la API para que vuelva a funcionar.";
    }

    if (contenedorMensaje) {
        contenedorMensaje.textContent = texto;
    }

    error.classList.remove("d-none");

    if (!actividad.classList.contains("d-none")) {
        estadoActual.textContent = "La investigación se interrumpió.";
    }
}


function esErrorDeApiSinSaldo(texto) {
    const t = String(texto || "").toLowerCase();

    return (
        t.includes("insufficient_quota") ||
        t.includes("exceeded your current quota") ||
        t.includes("billing") ||
        t.includes("credit") ||
        t.includes("sin saldo") ||
        t.includes("sin creditos") ||
        t.includes("sin créditos") ||
        t.includes("invalid_api_key") ||
        t.includes("incorrect api key") ||
        t.includes("api key") ||
        t.includes("quota")
    );
}


function escaparHTML(texto) {
    const div = document.createElement("div");
    div.textContent = texto ?? "";
    return div.innerHTML;
}


function escaparAtributo(texto) {
    return String(texto ?? "")
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
}


const chipsSugerencias = document.querySelectorAll(".sugerencia-chip");

chipsSugerencias.forEach((chip) => {
    chip.addEventListener("click", () => {
        const texto = chip.getAttribute("data-pregunta") || "";
        if (!texto) return;
        pregunta.value = texto;
        pregunta.focus();
    });
});


pregunta.addEventListener("keydown", (evento) => {
    const esCtrlOcmd = evento.ctrlKey || evento.metaKey;
    if (esCtrlOcmd && evento.key === "Enter") {
        evento.preventDefault();
        btnInvestigar.click();
    }
});


function iniciarTemporizador() {
    detenerTemporizador();
    segundosTranscurridos = 0;
    actualizarTextoTiempo();
    temporizadorInvestigacion = setInterval(() => {
        segundosTranscurridos += 1;
        actualizarTextoTiempo();
    }, 1000);
}


function detenerTemporizador() {
    if (temporizadorInvestigacion) {
        clearInterval(temporizadorInvestigacion);
        temporizadorInvestigacion = null;
    }
}


function actualizarTextoTiempo() {
    const el = document.getElementById("tiempoInvestigacion");
    if (!el) return;
    const min = Math.floor(segundosTranscurridos / 60);
    const seg = segundosTranscurridos % 60;
    const texto = min > 0
        ? `${min}m ${seg.toString().padStart(2, "0")}s`
        : `${seg}s`;
    el.textContent = texto;
}


const btnReintentar = document.getElementById("btnReintentar");
if (btnReintentar) {
    btnReintentar.addEventListener("click", () => {
        if (!ultimaPreguntaEnviada) return;
        pregunta.value = ultimaPreguntaEnviada;
        btnInvestigar.click();
    });
}


function mensajeSegunError(error, respuesta) {
    // Error de red: fetch no pudo conectar
    if (error instanceof TypeError) {
        return "No hay conexión a internet. Verifica tu red e intenta de nuevo.";
    }

    // Error HTTP con status conocido
    if (respuesta && typeof respuesta.status === "number") {
        const status = respuesta.status;
        if (status === 401 || status === 403) {
            return (
                "El servicio de IA rechazó la solicitud. Es probable que la " +
                "API key esté vencida o sin créditos. Este sitio es una demo; " +
                "el autor debe renovar la API."
            );
        }
        if (status === 429) {
            return (
                "El servicio de IA alcanzó su límite de uso o no tiene saldo " +
                "disponible. Este sitio es una demo; intenta más tarde."
            );
        }
        if (status === 500 || status === 502 || status === 503) {
            return (
                "El servicio no está disponible temporalmente. Si el problema " +
                "persiste, es probable que la API esté vencida o sin saldo. " +
                "Este sitio es una demo; intenta más tarde."
            );
        }
        if (status === 504) {
            return "La investigación tardó demasiado. Intenta con una pregunta más específica.";
        }
    }

    // Fallback: usar el mensaje del error o un genérico
    if (error && error.message) {
        return error.message;
    }
    return (
        "Ocurrió un error inesperado. Si se repite, es probable que la API " +
        "del autor esté vencida o sin saldo: este sitio es una demo."
    );
}


// --- Botones de acciones del reporte ---
const btnCopiarReporte = document.getElementById("btnCopiarReporte");
const btnDescargarReporte = document.getElementById("btnDescargarReporte");

if (btnCopiarReporte) {
    btnCopiarReporte.addEventListener("click", async () => {
        if (!reporteCompleto) return;
        try {
            await navigator.clipboard.writeText(reporteCompleto);
            const textoOriginal = btnCopiarReporte.innerHTML;
            btnCopiarReporte.innerHTML = '<i class="bi bi-check2 me-1"></i> Copiado';
            btnCopiarReporte.disabled = true;
            setTimeout(() => {
                btnCopiarReporte.innerHTML = textoOriginal;
                btnCopiarReporte.disabled = false;
            }, 2000);
        } catch (err) {
            alert("No se pudo copiar al portapapeles. Tu navegador puede no permitirlo.");
        }
    });
}

if (btnDescargarReporte) {
    btnDescargarReporte.addEventListener("click", () => {
        if (!reporteCompleto) return;

        const ahora = new Date();
        const yyyy = ahora.getFullYear();
        const mm = String(ahora.getMonth() + 1).padStart(2, "0");
        const dd = String(ahora.getDate()).padStart(2, "0");
        const hh = String(ahora.getHours()).padStart(2, "0");
        const min = String(ahora.getMinutes()).padStart(2, "0");

        const pregunta = ultimaPreguntaEnviada || "Investigación";
        const fecha = `${dd}/${mm}/${yyyy} ${hh}:${min}`;

        const encabezado =
            "# Agente Investigador — Reporte de investigación\n\n" +
            `**Pregunta:** ${pregunta}\n\n` +
            `**Fecha:** ${fecha}\n\n` +
            "---\n\n";

        const contenido = encabezado + reporteCompleto;
        const blob = new Blob([contenido], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);

        const enlace = document.createElement("a");
        enlace.href = url;
        enlace.download = `reporte-investigacion-${yyyy}-${mm}-${dd}-${hh}${min}.txt`;
        document.body.appendChild(enlace);
        enlace.click();
        document.body.removeChild(enlace);
        URL.revokeObjectURL(url);
    });
}


// =========================================================================
// Historial de investigaciones (localStorage)
// =========================================================================

const HISTORIAL_CLAVE = "agente-investigador-historial";
const HISTORIAL_MAX = 5;

const historialPanel = document.getElementById("historialPanel");
const historialOverlay = document.getElementById("historialOverlay");
const historialLista = document.getElementById("historialLista");
const btnAbrirHistorial = document.getElementById("btnAbrirHistorial");
const btnCerrarHistorial = document.getElementById("btnCerrarHistorial");
const btnLimpiarHistorial = document.getElementById("btnLimpiarHistorial");

function leerHistorial() {
    try {
        const crudo = localStorage.getItem(HISTORIAL_CLAVE);
        if (!crudo) return [];
        const datos = JSON.parse(crudo);
        return Array.isArray(datos) ? datos : [];
    } catch (err) {
        return [];
    }
}

function guardarHistorial(entradas) {
    try {
        localStorage.setItem(HISTORIAL_CLAVE, JSON.stringify(entradas));
    } catch (err) {
        console.warn("No se pudo guardar el historial:", err);
    }
}

function guardarEnHistorial(pregunta, reporte) {
    if (!pregunta || !reporte) return;
    const entradas = leerHistorial();
    // Eliminar duplicado por pregunta exacta
    const filtradas = entradas.filter((e) => e.pregunta !== pregunta);
    // Insertar al inicio
    filtradas.unshift({
        pregunta: pregunta,
        reporte: reporte,
        fecha: Date.now(),
    });
    // Recortar a máximo
    const recortadas = filtradas.slice(0, HISTORIAL_MAX);
    guardarHistorial(recortadas);
    renderizarHistorial();
}

function formatearFecha(ts) {
    const ahora = Date.now();
    const diff = Math.floor((ahora - ts) / 1000); // segundos
    if (diff < 60) return "hace unos segundos";
    if (diff < 3600) return `hace ${Math.floor(diff / 60)} min`;
    if (diff < 86400) return `hace ${Math.floor(diff / 3600)} h`;
    if (diff < 604800) return `hace ${Math.floor(diff / 86400)} d`;
    const fecha = new Date(ts);
    return fecha.toLocaleDateString("es-MX");
}

function renderizarHistorial() {
    if (!historialLista) return;
    const entradas = leerHistorial();

    if (entradas.length === 0) {
        historialLista.innerHTML = `
            <p class="historial-vacio">
                Aún no hay investigaciones guardadas.
            </p>
        `;
        return;
    }

    historialLista.innerHTML = entradas.map((entrada, indice) => {
        const preguntaEscapada = escaparHTML(entrada.pregunta);
        const fechaTexto = formatearFecha(entrada.fecha);
        return `
            <div class="historial-item" data-indice="${indice}">
                <div class="historial-item-info">
                    <p class="historial-item-pregunta">${preguntaEscapada}</p>
                    <p class="historial-item-fecha">${fechaTexto}</p>
                </div>
                <button
                    type="button"
                    class="historial-item-eliminar"
                    data-eliminar="${indice}"
                    title="Eliminar"
                >
                    <i class="bi bi-trash"></i>
                </button>
            </div>
        `;
    }).join("");

    // Listeners de cada item
    historialLista.querySelectorAll(".historial-item").forEach((item) => {
        item.addEventListener("click", (evento) => {
            // Si el clic fue en el botón eliminar, no restaurar
            if (evento.target.closest("[data-eliminar]")) return;
            const indice = parseInt(item.getAttribute("data-indice"), 10);
            restaurarDelHistorial(indice);
        });
    });

    // Listeners de los botones eliminar
    historialLista.querySelectorAll("[data-eliminar]").forEach((btn) => {
        btn.addEventListener("click", (evento) => {
            evento.stopPropagation();
            const indice = parseInt(btn.getAttribute("data-eliminar"), 10);
            eliminarDelHistorial(indice);
        });
    });
}

function restaurarDelHistorial(indice) {
    const entradas = leerHistorial();
    const entrada = entradas[indice];
    if (!entrada) return;

    // Restaurar la pregunta y el reporte
    if (typeof pregunta !== "undefined" && pregunta) {
        pregunta.value = entrada.pregunta;
    }
    ultimaPreguntaEnviada = entrada.pregunta;
    reporteCompleto = entrada.reporte;

    if (typeof renderizarReporteFinal === "function") {
        renderizarReporteFinal(entrada.reporte);
    }

    // Mostrar la sección de resultado si está oculta
    const seccionResultado = document.getElementById("resultado");
    if (seccionResultado) {
        seccionResultado.classList.remove("d-none");
    }

    // Scroll suave al resultado
    if (seccionResultado && seccionResultado.scrollIntoView) {
        seccionResultado.scrollIntoView({ behavior: "smooth", block: "start" });
    }

    cerrarHistorial();
}

function eliminarDelHistorial(indice) {
    const entradas = leerHistorial();
    entradas.splice(indice, 1);
    guardarHistorial(entradas);
    renderizarHistorial();
}

function abrirHistorial() {
    if (!historialPanel) return;
    renderizarHistorial();
    historialPanel.classList.add("historial-abierto");
    if (historialOverlay) historialOverlay.classList.remove("d-none");
    document.body.style.overflow = "hidden";
}

function cerrarHistorial() {
    if (!historialPanel) return;
    historialPanel.classList.remove("historial-abierto");
    if (historialOverlay) historialOverlay.classList.add("d-none");
    document.body.style.overflow = "";
}

// Listeners globales
if (btnAbrirHistorial) btnAbrirHistorial.addEventListener("click", abrirHistorial);
if (btnCerrarHistorial) btnCerrarHistorial.addEventListener("click", cerrarHistorial);
if (historialOverlay) historialOverlay.addEventListener("click", cerrarHistorial);
if (btnLimpiarHistorial) {
    btnLimpiarHistorial.addEventListener("click", () => {
        if (confirm("¿Borrar todo el historial de investigaciones?")) {
            guardarHistorial([]);
            renderizarHistorial();
        }
    });
}

// Cerrar con tecla Escape
document.addEventListener("keydown", (evento) => {
    if (evento.key === "Escape" && historialPanel && historialPanel.classList.contains("historial-abierto")) {
        cerrarHistorial();
    }
});

// Render inicial
renderizarHistorial();


// =========================================================================
// NAVEGACIÓN DEL REPORTE · acciones flotantes
// =========================================================================

const accionesFlotantes = document.getElementById("accionesFlotantes");
const btnNuevaPregunta = document.getElementById("btnNuevaPregunta");
const btnVolverArriba = document.getElementById("btnVolverArriba");

if (btnNuevaPregunta) {
    btnNuevaPregunta.addEventListener("click", () => {
        const composer = document.getElementById("composer");
        const campo = document.getElementById("pregunta");

        if (composer) {
            composer.scrollIntoView({
                behavior: "smooth",
                block: "start"
            });
        }

        if (campo) {
            setTimeout(() => {
                campo.focus({ preventScroll: true });
            }, 450);
        }
    });
}

if (btnVolverArriba) {
    btnVolverArriba.addEventListener("click", () => {
        window.scrollTo({
            top: 0,
            behavior: "smooth"
        });
    });
}
