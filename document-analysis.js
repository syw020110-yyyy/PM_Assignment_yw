(function (global) {
  "use strict";

  const P_NS = "http://schemas.openxmlformats.org/presentationml/2006/main";
  const R_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const REL_NS = "http://schemas.openxmlformats.org/package/2006/relationships";

  const pdfScript = global.document &&
    Array.from(global.document.scripts).find((script) => new URL(script.src, global.document.baseURI).pathname.endsWith("/pdf.min.js"));
  const fflateScript = global.document &&
    Array.from(global.document.scripts).find((script) => new URL(script.src, global.document.baseURI).pathname.endsWith("/fflate.js"));

  if (global.pdfjsLib && pdfScript && global.pdfjsLib.GlobalWorkerOptions) {
    const workerSrc = new URL("pdf.worker.min.js", pdfScript.src).href;
    global.pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
    console.info(`[PDF 분석] PDF.js ${global.pdfjsLib.version || "버전 미상"} 로드됨. Worker 경로: ${workerSrc}`);
  }

  if (global.fflate && typeof global.fflate.unzipSync === "function" && fflateScript) {
    console.info(`[PPTX 분석] fflate 로드됨. 스크립트 경로: ${fflateScript.src}`);
  }

  function requireFflate() {
    const fflate = global.fflate;
    if (!fflate || typeof fflate.unzipSync !== "function") {
      const source = fflateScript && fflateScript.src;
      const loadFailed = fflateScript && fflateScript.dataset.loadFailed === "true";
      const message = loadFailed
        ? `PPTX 분석 라이브러리(fflate)를 불러오지 못했습니다 (${source}). 브라우저 콘솔의 스크립트 로드 오류를 확인해 주세요.`
        : `PPTX 분석 라이브러리(fflate)가 준비되지 않았습니다${source ? ` (${source})` : " (스크립트 경로를 찾을 수 없음)"}.`;
      const error = new Error(message);
      console.error("[PPTX 분석] fflate 라이브러리를 사용할 수 없습니다.", {
        source: source || null,
        loadFailed: Boolean(loadFailed),
        hasGlobal: Boolean(fflate),
        error
      });
      throw error;
    }

    return fflate;
  }

  function requirePdfJs() {
    const pdfjsLib = global.pdfjsLib;
    if (!pdfjsLib || typeof pdfjsLib.getDocument !== "function") {
      const source = pdfScript && pdfScript.src;
      const loadFailed = pdfScript && pdfScript.dataset.loadFailed === "true";
      const message = loadFailed
        ? `PDF.js 라이브러리를 불러오지 못했습니다 (${source}). 브라우저 콘솔의 스크립트 로드 오류를 확인해 주세요.`
        : `PDF.js 라이브러리가 준비되지 않았습니다${source ? ` (${source})` : " (스크립트 경로를 찾을 수 없음)"}.`;
      const error = new Error(message);
      console.error("[PDF 분석] PDF.js 라이브러리를 사용할 수 없습니다.", {
        source: source || null,
        loadFailed: Boolean(loadFailed),
        error
      });
      throw error;
    }

    if (!pdfjsLib.GlobalWorkerOptions || !pdfjsLib.GlobalWorkerOptions.workerSrc) {
      const error = new Error("PDF.js Worker 경로가 설정되지 않았습니다.");
      console.error("[PDF 분석] PDF.js Worker 초기화에 실패했습니다.", error);
      throw error;
    }

    return pdfjsLib;
  }

  function parseXml(bytes, name) {
    const text = new TextDecoder("utf-8").decode(bytes);
    const xml = new DOMParser().parseFromString(text, "application/xml");
    if (xml.getElementsByTagName("parsererror").length) {
      throw new Error(`${name}의 문서 구조를 읽을 수 없습니다.`);
    }
    return xml;
  }

  function fileType(file) {
    const name = file.name.toLocaleLowerCase("ko-KR");
    if (name.endsWith(".pdf")) return "pdf";
    if (name.endsWith(".pptx")) return "pptx";
    throw new Error(`${file.name}: PDF와 PPTX 파일만 분석할 수 있습니다.`);
  }

  async function analyzePdf(file) {
    const pdfjsLib = requirePdfJs();
    let pdfDocument;
    try {
      pdfDocument = await pdfjsLib.getDocument({
        data: new Uint8Array(await file.arrayBuffer()),
        useSystemFonts: true
      }).promise;
    } catch (error) {
      const details = error instanceof Error ? error.message : String(error);
      console.error(`[PDF 분석] ${file.name} 처리 중 PDF.js 오류`, error);
      if (/worker|workerSrc|api version/i.test(details)) {
        throw new Error(`${file.name}: PDF.js Worker를 실행하지 못했습니다. Worker 경로와 PDF.js/Worker 버전을 확인해 주세요. ${details}`);
      }
      throw new Error(`${file.name}: PDF 파일 분석에 실패했습니다. 파일 손상·암호화 여부를 확인해 주세요. ${details}`);
    }

    try {
      let unitCount = null;
      try {
        if (Number.isSafeInteger(pdfDocument.numPages) && pdfDocument.numPages > 0) {
          unitCount = pdfDocument.numPages;
        }
      } catch (error) {
        unitCount = null;
      }
      return { unitCount };
    } finally {
      await pdfDocument.destroy();
    }
  }

  function allElements(root, namespace, name) {
    return Array.from(root.getElementsByTagNameNS(namespace, name));
  }

  function resolveTarget(target) {
    const parts = (target.startsWith("/") ? target.slice(1) : `ppt/${target}`).split("/");
    const normalized = [];
    for (const part of parts) {
      if (part === "..") normalized.pop();
      else if (part && part !== ".") normalized.push(part);
    }
    return normalized.join("/");
  }

  function orderedSlidePaths(zip) {
    const presentation = zip["ppt/presentation.xml"];
    const relationships = zip["ppt/_rels/presentation.xml.rels"];
    if (presentation && relationships) {
      const presentationXml = parseXml(presentation, "PPTX 목차");
      const relXml = parseXml(relationships, "PPTX 연결 정보");
      const targets = new Map(
        allElements(relXml, REL_NS, "Relationship")
          .map((relation) => [relation.getAttribute("Id"), relation.getAttribute("Target")])
      );
      const ids = allElements(presentationXml, P_NS, "sldId")
        .map((slide) => slide.getAttributeNS(R_NS, "id") || slide.getAttribute("r:id"));
      const ordered = ids.map((id) => targets.get(id)).filter(Boolean).map(resolveTarget);
      if (ordered.length && ordered.every((path) => zip[path])) return ordered;
    }

    return Object.keys(zip)
      .filter((path) => /^ppt\/slides\/slide\d+\.xml$/i.test(path))
      .sort((a, b) => Number(a.match(/slide(\d+)/i)[1]) - Number(b.match(/slide(\d+)/i)[1]));
  }

  async function analyzePptx(file) {
    const fflate = requireFflate();
    let zip;
    try {
      zip = fflate.unzipSync(new Uint8Array(await file.arrayBuffer()));
    } catch (error) {
      console.error(`[PPTX 분석] ${file.name} 압축 해제 실패`, error);
      const details = error instanceof Error ? error.message : String(error);
      throw new Error(`${file.name}: PPTX 파일 압축을 풀 수 없습니다. 파일이 손상되지 않았는지 확인해 주세요. ${details}`);
    }

    if (!zip["[Content_Types].xml"] ||
        !zip["ppt/presentation.xml"] ||
        !zip["ppt/_rels/presentation.xml.rels"]) {
      throw new Error(`${file.name}: PPTX 문서 구조를 찾을 수 없습니다. 지원되는 PPTX 파일인지 확인해 주세요.`);
    }

    const paths = orderedSlidePaths(zip);
    return { unitCount: paths.length > 0 ? paths.length : null };
  }

  async function analyzeFile(file) {
    const type = fileType(file);
    const result = type === "pdf" ? await analyzePdf(file) : await analyzePptx(file);
    return { sourceType: type, unitCount: result.unitCount };
  }

  function weekNumberFromName(fileName) {
    const baseName = fileName.replace(/\.[^.]+$/, "");
    const englishRange = /(?:^|[^a-z0-9])week[\s_-]*\d+\s*(?:-|~|～|–|—|\bto\b)\s*\d+(?=$|[^a-z0-9])/i;
    const koreanRange = /(?:^|[^0-9])\d+\s*(?:-|~|～|–|—)\s*\d+\s*주차(?![0-9])/;
    if (englishRange.test(baseName) || koreanRange.test(baseName)) return null;

    const numbers = [];
    for (const match of baseName.matchAll(/(?:^|[^a-z0-9])week[\s_-]*(\d+)(?=$|[^a-z0-9])/gi)) {
      numbers.push(Number(match[1]));
    }
    for (const match of baseName.matchAll(/(?:^|[^0-9])(\d+)\s*주차(?![0-9])/g)) {
      numbers.push(Number(match[1]));
    }
    const uniqueNumbers = [...new Set(numbers)];
    return uniqueNumbers.length === 1 ? uniqueNumbers[0] : null;
  }

  function groupFiles(files) {
    const groups = new Map();
    for (const file of files) {
      const weekNumber = weekNumberFromName(file.name);
      const key = weekNumber === null ? `file:${file.id}` : `week:${weekNumber}`;
      if (!groups.has(key)) {
        groups.set(key, {
          id: `item-${Math.random().toString(36).slice(2, 11)}`,
          title: weekNumber === null ? file.name : `Week ${weekNumber}`,
          weekNumber,
          sources: []
        });
      }
      groups.get(key).sources.push({
        fileId: file.id,
        fileName: file.name,
        sourceType: file.sourceType,
        unitCount: file.unitCount
      });
    }
    return [...groups.values()];
  }

  global.StudyDocumentAnalysis = { analyzeFile, fileType, groupFiles, weekNumberFromName };
})(globalThis);
