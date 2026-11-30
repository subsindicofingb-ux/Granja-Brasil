export type ParsedShippingLabel = {
  recipientName: string | null;
  buyerCode: string | null;
  unitNumber: string | null;
  buildingName: string | null;
  block: string | null;
  complement: string | null;
  reference: string | null;
  trackingCode: string | null;
  invoiceNumber: string | null;
  invoiceSeries: string | null;
  invoiceIssuedOn: string | null;
  dispatch: string | null;
  eta: string | null;
  destinationAddress: string | null;
  destinationCity: string | null;
  destinationCep: string | null;
  senderName: string | null;
  senderDocument: string | null;
  route: string | null;
  carrierBrand: string | null;
  description: string;
  carrier: string | null;
  notes: string;
};

const SMALL_WORDS = new Set(["de", "da", "do", "das", "dos", "e"]);
const COMPANY_WORDS = new Set(["LTDA", "ME", "EPP", "EIRELI", "SA", "S/A", "S.A", "S.A."]);
const FIELD_START =
  /^(ENDERE[CÇ]O|COMPLEMENTO|REFERENCIA|CEP|CIDADE|ENVIO|DESPACHAR|DESTINATARIO|DANFE|TIPO|NF|NFE|SERIE|EMISSAO|REMETENTE)\b/;

function fold(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
}

function cleanLines(text: string) {
  return text
    .replace(/\r/g, "")
    .split("\n")
    .map((line) => line.replace(/\|/g, " ").replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0);
}

function titleCase(value: string, keepCompanyWords = false) {
  return value
    .trim()
    .split(/(\s+)/)
    .map((part, index) => {
      if (!part || /^\s+$/.test(part)) {
        return part;
      }

      const upper = fold(part).replace(/[^A-Z0-9./]/g, "");
      if (keepCompanyWords && COMPANY_WORDS.has(upper)) {
        return upper === "S.A" ? "S.A." : upper;
      }

      const word = part.toLocaleLowerCase("pt-BR");
      if (index > 0 && SMALL_WORDS.has(word)) {
        return word;
      }

      return word.charAt(0).toLocaleUpperCase("pt-BR") + word.slice(1);
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

function isFieldStart(line: string) {
  return FIELD_START.test(fold(line));
}

function fixBrokenSlash(value: string) {
  return value.replace(
    /(\d)\s*[íi]\s*(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)\b/i,
    "$1/$2",
  );
}

function captureWrappedField(lines: string[], label: RegExp) {
  for (let index = 0; index < lines.length; index += 1) {
    const match = (lines[index] ?? "").match(label);
    if (!match) {
      continue;
    }

    let value = trimFieldNoise(match[1] ?? "");
    const next = (lines[index + 1] ?? "").trim();
    const nextWord = next.match(/^[A-Za-zÀ-ÿ]{3,14}/)?.[0];
    if (value && nextWord && /(?:,|\b(?:de|da|do|e))$/i.test(value)) {
      value = trimFieldNoise(`${value} ${nextWord}`);
    }
    return value;
  }

  return "";
}

function trimFieldNoise(value: string) {
  const kept: string[] = [];
  for (const word of value.replace(/\s+/g, " ").trim().split(" ")) {
    const letters = word.replace(/[^\p{L}\p{N}]/gu, "");
    if (!letters) {
      break;
    }

    if (letters.length === 1 && !/^[eaod]$/i.test(letters) && kept.length >= 2) {
      break;
    }

    kept.push(word.replace(/^[^A-Za-zÀ-ÿ0-9]+|[^A-Za-zÀ-ÿ0-9,./-]+$/gu, ""));
  }

  return kept.join(" ").replace(/[,:;\-]+$/g, "").trim();
}

function captureField(lines: string[], label: RegExp) {
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = line.match(label);
    if (!match) {
      continue;
    }

    const inline = match[1]?.trim() ?? "";
    const next = lines[index + 1]?.trim() ?? "";
    if (inline && !isFieldStart(inline)) {
      if (inline.length < 8 && next && !isFieldStart(next)) {
        return `${inline} ${next}`.trim();
      }
      return inline;
    }

    if (next && !isFieldStart(next)) {
      return next;
    }
  }

  return null;
}

function limit(value: string | null, max: number) {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return null;
  }
  return trimmed.slice(0, max);
}

function formatCep(value: string | null) {
  const digits = value?.replace(/\D/g, "") ?? "";
  if (digits.length !== 8) {
    return null;
  }
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

function normalizeUnitToken(token: string) {
  const digits = token.toUpperCase().replace(/O/g, "0").replace(/I/g, "1").replace(/[S]/g, "5");
  if (/^\d+$/.test(digits)) {
    return String(Number(digits));
  }
  return token.toUpperCase();
}

function parsePlace(raw: string | null) {
  const text = fold(raw ?? "");
  const unit = text.match(
    /\b(?:APARTAMENTO|APTO|APT|AP|UNIDADE|CASA|CS)\.?\s*[:\-.]?\s*([A-Z0-9]{1,8})\b/,
  );
  const block = text.match(/\bBLOCO\.?\s*([A-Z0-9]{1,6})\b/);
  const buildingMatch = text.match(
    /\b(?:EDIFICIO|EDIFIC|EDIF|ED|EC)\.?\s+([A-Z]{4,}(?:\s+[A-Z]{4,}){0,2})/,
  );
  let buildingName: string | null = null;
  if (buildingMatch?.[1]) {
    const words = buildingMatch[1].split(/\s+/);
    while (
      words.length > 0 &&
      /^(APARTAMENTO|APTO|APT|AP|UNIDADE|BLOCO|CASA|CONDOMINIO)$/.test(words[words.length - 1] ?? "")
    ) {
      words.pop();
    }
    buildingName = words.length > 0 ? words.join(" ") : null;
  }

  return {
    unitNumber: unit?.[1] ? normalizeUnitToken(unit[1]) : null,
    block: block?.[1] ? normalizeUnitToken(block[1]) : null,
    buildingName,
  };
}

const NAME_BREAKS = new Set([
  "RUA",
  "AVENIDA",
  "AV",
  "ESTRADA",
  "EST",
  "ALAMEDA",
  "TRAVESSA",
  "RODOVIA",
  "PRACA",
  "AP",
  "APTO",
  "APT",
  "APARTAMENTO",
  "ED",
  "EDIFICIO",
  "BLOCO",
  "CASA",
  "CEP",
]);

function extractPersonName(line: string) {
  const cleaned = line.replace(/^[^A-Za-zÀ-ÿ]+/, "");
  const kept: string[] = [];
  for (const word of cleaned.split(/\s+/)) {
    const letters = word.replace(/[^A-Za-zÀ-ÿ]/g, "");
    if (letters.length < 2 || /\d/.test(word) || NAME_BREAKS.has(fold(letters))) {
      break;
    }
    kept.push(letters);
    if (kept.length === 6) {
      break;
    }
  }

  const name = kept.join(" ");
  return looksLikePersonName(name) ? name : null;
}

function looksLikePersonName(line: string) {
  const folded = fold(line);
  if (folded.length < 5 || folded.length > 80 || /\d{3,}/.test(folded)) {
    return false;
  }
  if (
    /\b(LTDA|EIRELI|COMERCIO|ENDERECO|COMPLEMENTO|REFERENCIA|DESTINATARIO|DANFE|ENVIO|CORREIOS|CEP|CIDADE|DESPACHAR|TOTAL|EXPRESS|MERCADO|LIVRE|SHOPEE|AMAZON|JADLOG|LOGGI|SHEIN|MAGALU)\b/.test(
      folded,
    )
  ) {
    return false;
  }

  const words = folded.split(/[^A-Z]+/).filter((word) => word.length > 1);
  const substantial = words.filter((word) => word.length >= 3);
  return substantial.length >= 2 && words.length <= 6;
}

function splitBuyerCode(line: string) {
  const match = line.match(/\(\s*([A-Za-z]{2,}\d{2,})\s*\)\s*$/);
  return {
    name: line.replace(/\s*\(\s*[A-Za-z]{2,}\d{2,}\s*\)\s*$/, "").trim(),
    code: match?.[1]?.toUpperCase() ?? null,
  };
}

function buyerCodeOnLine(line: string) {
  return fold(line).match(/\(([A-Z]{2,}\d{2,})\)/)?.[1] ?? null;
}

function skipNameGap(line: string) {
  if (buyerCodeOnLine(line)) {
    return true;
  }

  const words = fold(line).match(/[A-Z]{3,}/g) ?? [];
  return words.length < 2;
}

function nameAbove(lines: string[], index: number) {
  let code: string | null = null;
  for (let back = index - 1; back >= Math.max(0, index - 6); back -= 1) {
    const line = lines[back] ?? "";
    code = code ?? buyerCodeOnLine(line);
    const name = extractPersonName(line);
    if (name) {
      const split = splitBuyerCode(name);
      return { name: split.name, code: split.code ?? code };
    }
    if (!skipNameGap(line)) {
      break;
    }
  }

  return { name: null as string | null, code };
}

function readRecipient(lines: string[]) {
  const labeled = captureField(
    lines,
    /(?:nome do destinat[aá]rio|destinat[aá]rio)\s*:?\s*(.*)/i,
  );
  const labeledName = labeled ? extractPersonName(labeled) : null;
  if (labeledName) {
    const split = splitBuyerCode(labeledName);
    return { name: split.name, code: split.code ?? (labeled ? buyerCodeOnLine(labeled) : null) };
  }

  const addressIndexes = lines
    .map((line, index) => (/\bendere[cç]o\b/i.test(line) ? index : -1))
    .filter((index) => index >= 0);
  let found = { name: null as string | null, code: null as string | null };
  for (const index of [...addressIndexes].reverse()) {
    const above = nameAbove(lines, index);
    if (above.name) {
      return above;
    }
    found = above.code ? above : found;
  }

  return found;
}

function readSender(lines: string[]) {
  const labeled = captureField(lines, /remetente\s*:?\s*(.*)/i);
  const candidates = labeled ? [labeled, ...lines] : lines;
  for (const line of candidates) {
    if (/^endere[cç]o\b|^cidade\b|^complemento\b|^refer[eê]ncia\b/i.test(line)) {
      continue;
    }

    const folded = fold(line);
    const company = folded.match(
      /([A-Z]{2,}(?:\s+[A-Z]{2,}){0,6}\s+(?:LTDA|EIRELI|EPP|S\/A|S\.A))\b/,
    );
    if (!company?.[1]) {
      continue;
    }

    const words = company[1].split(/\s+/);
    const suffix = words[words.length - 1] ?? "";
    const body = words.slice(0, -1);
    while (body.length > 2 && (body[0]?.length ?? 0) <= 3) {
      body.shift();
    }

    const hashed = line.match(/#\s*(\d{4,})/);
    const nearby = hashed ? null : line.match(/\b(\d{7,12})\b/);
    return {
      senderName: titleCase([...body, suffix].join(" "), true),
      senderDocument: hashed?.[1] ? `#${hashed[1]}` : (nearby?.[1] ?? null),
    };
  }

  return { senderName: null, senderDocument: null };
}

function matchShipment(compact: string) {
  if (/^[A-Z]{2}\d{9}[A-Z]{2}$/.test(compact) || /^[A-Z]{3,6}\d{6,16}[A-Z]{0,3}$/.test(compact)) {
    return compact;
  }
  return null;
}

function shipmentCode(value: string) {
  const compact = fold(value).replace(/[^A-Z0-9]/g, "");
  const direct = matchShipment(compact);
  if (direct) {
    return direct;
  }

  const repaired = compact.replace(/(\d)[IL](?=\d)/g, "$1").replace(/(\d)O(?=\d)/g, "$10");
  return repaired === compact ? null : matchShipment(repaired);
}

function readTracking(lines: string[], codes: string[]) {
  for (const line of lines) {
    const labeled = fold(line).match(/\bENV[A-Z]{1,4}\D{0,12}(\d{10,14})\b/);
    if (labeled?.[1]) {
      return labeled[1];
    }
  }

  const tokens = [
    ...codes,
    ...lines.flatMap((line) => fold(line).split(/[^A-Z0-9]+/)),
  ];
  for (const value of tokens) {
    const code = shipmentCode(value);
    if (code) {
      return code;
    }
  }

  for (const code of codes) {
    const compact = code.replace(/\s+/g, "");
    if (/^\d{10,14}$/.test(compact)) {
      return compact;
    }
  }

  for (const line of lines) {
    const solo = fold(line).match(/^\d{10,14}$/);
    if (solo?.[0]) {
      return solo[0];
    }
  }

  return null;
}

function readVolumeCode(lines: string[], trackingCode: string | null) {
  for (const line of lines) {
    const compact = fold(line).replace(/[^A-Z0-9]/g, "");
    const digits = compact.replace(/\D/g, "");
    if (
      digits.length >= 16 &&
      digits.length <= 22 &&
      digits.length >= compact.length * 0.8 &&
      digits !== trackingCode
    ) {
      return digits;
    }
  }
  return null;
}

function readService(lines: string[]) {
  const folded = lines.map((line) => fold(line));
  if (!folded.some((line) => line.includes("TOTAL EXPRESS") || line.includes("TOTALEXPRESS"))) {
    return null;
  }
  return folded.some((line) => /\bSTD\b/.test(line)) ? "STD" : null;
}

function readCarrierRoute(lines: string[]) {
  for (const line of lines) {
    const route = fold(line).match(/\b\d{2}-[A-Z]{2}-[A-Z]{2}-[A-Z0-9]+(?:-\[[A-Z0-9]+\])?/);
    if (route?.[0]) {
      return route[0];
    }
  }
  return null;
}

const BRAZIL_STATES = new Set([
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG",
  "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
]);

function titleCasePlace(value: string) {
  return titleCase(value).replace(/\s+([A-Za-z]{2})$/g, (suffix, state: string) => {
    const upper = state.toUpperCase();
    return BRAZIL_STATES.has(upper) ? ` ${upper}` : suffix;
  });
}

function looksLikeStreet(line: string) {
  return /^(?:av\.?|avenida|rua|r\.|estrada|est\.?|alameda|travessa|rodovia|pra[cç]a)\b/i.test(line);
}

function lineCep(line: string) {
  const match = line.match(/^(\d{5})\s*-?\s*(\d{3})(?:\s+(.+))?$/);
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return {
    cep: `${match[1]}-${match[2]}`,
    city: match[3]?.trim() || null,
  };
}

type PlaceHit = {
  unitNumber: string | null;
  buildingName: string | null;
  block: string | null;
  score: number;
};

function scorePlace(
  place: { unitNumber: string | null; buildingName: string | null; block: string | null },
  line: string,
) {
  let score = 0;
  if (place.unitNumber) {
    score += place.unitNumber.length >= 3 ? 4 : 2;
    if (place.buildingName) {
      score += 5;
    }
  } else if (place.buildingName) {
    score += 3;
  }
  if (place.block) {
    score += 2;
  }
  if (/\b(?:XSP|SRJ|XMG|XRS|XPR|XSC|CSP)\d/.test(fold(line))) {
    score -= 8;
  }
  return score;
}

function longerUnit(left: string, right: string) {
  return left.length >= right.length ? left : right;
}

function choosePlace(hits: PlaceHit[]) {
  const usable = hits.filter((hit) => hit.score > 0);
  const pool = usable.length > 0 ? usable : hits;
  let unitNumber: string | null = null;
  let unitScore = -1;
  let buildingName: string | null = null;
  let buildingScore = -1;
  let block: string | null = null;
  let blockScore = -1;

  for (const hit of pool) {
    if (hit.unitNumber) {
      const extendsCurrent =
        unitNumber !== null &&
        (hit.unitNumber.startsWith(unitNumber) || unitNumber.startsWith(hit.unitNumber));
      if (extendsCurrent && unitNumber) {
        const longer = longerUnit(hit.unitNumber, unitNumber);
        if (longer === hit.unitNumber && hit.score + 3 >= unitScore) {
          unitNumber = longer;
          unitScore = Math.max(unitScore, hit.score);
        }
      } else if (hit.score > unitScore) {
        unitNumber = hit.unitNumber;
        unitScore = hit.score;
      }
    }
    if (hit.buildingName && hit.score > buildingScore) {
      buildingName = hit.buildingName;
      buildingScore = hit.score;
    }
    if (hit.block && hit.score > blockScore) {
      block = hit.block;
      blockScore = hit.score;
    }
  }

  return { unitNumber, buildingName, block };
}

function readRecipientBlock(lines: string[]) {
  const start = lines.findIndex((line) => /destinat[aá]rio/i.test(line));
  const scoped = start >= 0 ? lines.slice(start, start + 8) : lines;
  const place = choosePlace(
    lines.map((line) => {
      const parsed = parsePlace(line);
      return { ...parsed, score: scorePlace(parsed, line) };
    }),
  );
  let address: string | null = null;
  let neighborhood: string | null = null;
  let cep: string | null = null;
  let city: string | null = null;

  for (const line of scoped) {
    if (shipmentCode(line) || /^\d{16,}$/.test(fold(line).replace(/\s+/g, ""))) {
      break;
    }

    const cepLine = lineCep(line);
    if (cepLine) {
      cep = cep ?? cepLine.cep;
      city = city ?? cepLine.city;
      continue;
    }
    if (/destinat[aá]rio/i.test(line) || extractPersonName(line)) {
      continue;
    }
    const placeOnLine = parsePlace(line);
    if (!address && (looksLikeStreet(line) || placeOnLine.unitNumber)) {
      address = line;
      continue;
    }
    if (placeOnLine.buildingName && !placeOnLine.unitNumber) {
      continue;
    }
    if (
      address &&
      !neighborhood &&
      !city &&
      /^[A-Za-zÀ-ÿ][A-Za-zÀ-ÿ\s.'-]{1,40}$/.test(line)
    ) {
      neighborhood = line;
    }
  }

  const cityParts = [neighborhood, city].filter(Boolean).join(", ");
  return {
    place,
    address,
    cep,
    city: cityParts || null,
  };
}

function parseNfeKey(key: string) {
  if (!/^\d{44}$/.test(key)) {
    return null;
  }

  const month = Number(key.slice(4, 6));
  const series = Number(key.slice(22, 25));
  const number = Number(key.slice(25, 34));
  if (month < 1 || month > 12 || !Number.isFinite(series) || !Number.isFinite(number) || number <= 0) {
    return null;
  }

  return { number: String(number), series: String(series) };
}

function readInvoice(lines: string[], codes: string[]) {
  const folded = lines.map((line) => fold(line)).join("\n");
  const invoice = folded.match(/\bNF(?:E)?\s*[:.]?\s*(\d{1,9})/);
  const series = folded.match(/\bSERIE\s*[:.]?\s*(\d{1,3})/);
  const issued = folded.match(/\bEMISSAO\b\s*:?\s*(\d{2}\/\d{2}\/\d{4})/);
  let invoiceNumber = invoice?.[1] ? String(Number(invoice[1])) : null;
  let invoiceSeries = series?.[1] ? String(Number(series[1])) : null;

  const keys = [
    ...codes.map((code) => code.replace(/\D/g, "")),
    ...lines.map((line) => fold(line).replace(/\s+/g, "")),
  ];
  for (const key of keys) {
    const found = key.match(/\d{44}/);
    const parsed = found ? parseNfeKey(found[0]) : null;
    if (!parsed) {
      continue;
    }
    invoiceNumber = invoiceNumber ?? parsed.number;
    invoiceSeries = invoiceSeries ?? parsed.series;
    break;
  }

  return {
    invoiceNumber,
    invoiceSeries,
    invoiceIssuedOn: issued?.[1] ?? null,
  };
}

function detectBrand(lines: string[], codes: string[]) {
  const folded = lines.map((line) => fold(line)).join("\n");
  const urls = codes.join(" ");
  if (
    /MERCADO\s*LIVRE|MERCADO\s*ENVIOS|MERCADOLIVRE|MERCADOLIBRE/.test(folded) ||
    /mercadoli(vre|bre)/i.test(urls)
  ) {
    return "Mercado Livre";
  }
  if (/\b[A-Z]{3}\d{1,2}\s*>\s*[A-Z]{3}\d{1,2}/.test(folded)) {
    return "Mercado Livre";
  }
  if (/\bDESPACHAR\b/.test(folded) && /\b(XSP|SRJ|XMG|XRS|XPR|XSC)\d/.test(folded)) {
    return "Mercado Livre";
  }
  if (/\bCORREIOS\b/.test(folded) || /\b[A-Z]{2}\d{9}[A-Z]{2}\b/.test(folded)) {
    return "Correios";
  }
  if (/\bSHOPEE\b/i.test(folded) || /shopee/i.test(urls)) return "Shopee";
  if (/\bAMAZON\b/.test(folded) || /amazon/i.test(urls)) return "Amazon";
  if (/\bMAGALU\b|\bMAGAZINE\s+LUIZA\b/.test(folded)) return "Magalu";
  if (/\bJADLOG\b/.test(folded)) return "Jadlog";
  if (/\bLOGGI\b/.test(folded)) return "Loggi";
  if (/\bSHEIN\b/.test(folded)) return "Shein";
  if (/\bTOTAL\s+EXPRESS\b/.test(folded)) return "Total Express";
  return null;
}

function buildDescription(input: {
  carrierBrand: string | null;
  invoiceNumber: string | null;
  trackingCode: string | null;
  recipientName: string | null;
}) {
  if (input.carrierBrand || input.invoiceNumber) {
    const head = input.carrierBrand ? `Encomenda ${input.carrierBrand}` : "Encomenda";
    const text = input.invoiceNumber ? `${head} — NF ${input.invoiceNumber}` : head;
    return text.slice(0, 500);
  }
  if (input.trackingCode) {
    return `Encomenda ${input.trackingCode}`.slice(0, 500);
  }
  if (input.recipientName) {
    return "Encomenda";
  }
  return "";
}

function buildCarrier(brand: string | null, senderName: string | null) {
  if (brand && senderName) {
    return `${brand} · ${senderName}`.slice(0, 120);
  }
  return (brand ?? senderName)?.slice(0, 120) ?? null;
}

function buildNotes(input: Omit<ParsedShippingLabel, "description" | "carrier" | "notes">) {
  const lines: string[] = [];
  if (input.trackingCode) lines.push(`Envio ${input.trackingCode}`);

  const invoice = [
    input.invoiceNumber ? `NF ${input.invoiceNumber}` : null,
    input.invoiceSeries ? `série ${input.invoiceSeries}` : null,
    input.invoiceIssuedOn ? `emissão ${input.invoiceIssuedOn}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  if (invoice) lines.push(invoice);

  const schedule = [
    input.dispatch ? `Despacho: ${input.dispatch}` : null,
    input.eta ? `Previsão: ${input.eta}` : null,
  ]
    .filter(Boolean)
    .join(". ");
  if (schedule) lines.push(schedule);
  if (input.buyerCode) lines.push(`Comprador: ${input.buyerCode}`);
  if (input.complement) lines.push(`Complemento: ${input.complement}`);
  if (input.reference) lines.push(`Referência: ${input.reference}`);

  const destination = [
    input.destinationAddress,
    input.destinationCity,
    input.destinationCep ? `CEP ${input.destinationCep}` : null,
  ]
    .filter(Boolean)
    .join(" — ");
  if (destination) lines.push(`Destino: ${destination}`);
  if (input.senderName) {
    lines.push(`Remetente: ${input.senderName}${input.senderDocument ? ` ${input.senderDocument}` : ""}`);
  }
  if (input.route) lines.push(`Rota: ${input.route}`);
  return lines.join("\n").slice(0, 2000);
}

export function parseShippingLabel(text: string, codes: string[] = []): ParsedShippingLabel {
  const lines = cleanLines(text);
  const folded = lines.map((line) => fold(line)).join("\n");
  const recipient = readRecipient(lines);
  const sender = readSender(lines);
  const invoice = readInvoice(lines, codes);
  const complement = limit(
    trimFieldNoise(captureField(lines, /complemento\s*:?\s*(.*)/i) ?? ""),
    160,
  );
  const recipientBlock = readRecipientBlock(lines);
  const complementPlace = parsePlace(complement);
  const place = choosePlace([
    { ...recipientBlock.place, score: scorePlace(recipientBlock.place, complement ?? "") },
    { ...complementPlace, score: scorePlace(complementPlace, complement ?? "") },
  ]);
  const reference = limit(trimFieldNoise(captureField(lines, /refer[eê]ncia\s*:?\s*(.*)/i) ?? ""), 160);
  const route =
    folded.match(/\b[A-Z]{3}\d{1,2}\s*>\s*[A-Z]{3}\d{1,2}(?:\s*>\s*[A-Z]{3}\d{1,2})*/)?.[0] ??
    readCarrierRoute(lines);
  const eta = folded.match(/\b(?:SEG|TER|QUA|QUI|SEX|SAB|DOM)\s+\d{2}\/\d{2}\/\d{4}\b/)?.[0] ?? null;
  const dispatch = fixBrokenSlash(
    trimFieldNoise(captureField(lines, /desp\w{0,6}char\s*[:.]?\s*(.*)/i) ?? ""),
  );
  const labeledAddress = captureWrappedField(lines, /endere[cç]o\s*:?\s*(.*)/i);
  const labeledCity = captureWrappedField(lines, /cidade de destino\s*:?\s*(.*)/i);
  const address = labeledAddress || recipientBlock.address || "";
  const city = labeledCity || recipientBlock.city || "";
  const cep =
    recipientBlock.cep ??
    formatCep(folded.match(/\bCEP\b\s*:?\s*(\d{5})\s*-?\s*(\d{3})\b/)?.[0] ?? null);
  const carrierBrand = detectBrand(lines, codes);
  const recipientName = recipient.name ? titleCase(recipient.name) : null;

  const parsed = {
    recipientName,
    buyerCode: recipient.code,
    unitNumber: place.unitNumber,
    buildingName: place.buildingName,
    block: place.block,
    complement: complement ? titleCase(complement) : null,
    reference: reference ? titleCase(reference) : null,
    trackingCode: readTracking(lines, codes),
    invoiceNumber: invoice.invoiceNumber,
    invoiceSeries: invoice.invoiceSeries,
    invoiceIssuedOn: invoice.invoiceIssuedOn,
    dispatch: dispatch ? titleCase(dispatch) : null,
    eta: eta ? titleCase(eta) : null,
    destinationAddress: address ? titleCase(address) : null,
    destinationCity: city ? titleCasePlace(city) : null,
    destinationCep: cep,
    senderName: sender.senderName,
    senderDocument: sender.senderDocument,
    route,
    carrierBrand,
    description: "",
    carrier: null,
    notes: "",
  };
  const service = readService(lines);
  const volumeCode = readVolumeCode(lines, parsed.trackingCode);
  const extraNotes = [
    service ? `Serviço: ${service}` : null,
    volumeCode ? `Código ${volumeCode}` : null,
  ].filter(Boolean);

  return {
    ...parsed,
    description: buildDescription(parsed),
    carrier: buildCarrier(carrierBrand, sender.senderName),
    notes: [buildNotes(parsed), ...extraNotes].filter(Boolean).join("\n").slice(0, 2000),
  };
}
