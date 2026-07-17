# Document Guardian

Controle automático de vencimento de documentos (alvarás, licenças, certidões negativas, certificados) para escritórios de contabilidade. **100% client-side**: HTML + JavaScript puro, sem backend e sem build step — nenhum dado sai da sua máquina.

## Como rodar

1. Sirva a pasta por um servidor local (módulos ES não funcionam via `file://`):
   ```
   npx serve .
   # ou: python -m http.server 8080
   ```
2. Abra `http://localhost:8080` no **Chrome ou Edge** (ver limitações abaixo).
3. Clique em **Selecionar Pasta** e escolha a pasta raiz (uma subpasta por empresa cliente). Nas próximas sessões, use **↻ Reabrir pasta** — a permissão é reconfirmada com um clique.
4. Inicie a análise. A primeira varredura completa pode demorar (OCR é pesado); reprocessamentos são incrementais graças ao cache por hash no IndexedDB.

## Como funciona a classificação (híbrida: local + IA opcional)

A identificação de tipo e data de validade é feita por heurística local com **pontuação de confiança explícita** (0–100) por documento:

- **Tipo (até 40 pts)** — padrões testados no conteúdo extraído (peso maior) e no nome do arquivo (peso menor, com normalização de `_`/`-`/`.`). Ambiguidade entre tipos reduz a pontuação.
- **Data (até 45 pts)** — data ancorada em palavra-chave de validade ("válido até", "vencimento", "validade final") vale muito; data "solta" no texto vale pouco.
- **Qualidade do texto (até 15 pts)** — texto nativo de PDF é confiável; OCR degradado (baixa confiança do Tesseract, alta proporção de caracteres estranhos) penaliza.

O motor de datas é desenhado para OCR real: reconhece datas com espaços e pontos ("31 / 12 . 2026"), palavras-chave sem acento ("VALIDO ATE"), keyword antes ou depois da data, mês abreviado, **"válido por N anos/meses" + data de emissão** (padrão de AVCB/CLCB e vigilância sanitária, com a validade calculada) e **"exercício AAAA"** de alvarás municipais (vale até 31/12).

Itens com confiança baixa recebem o status **Requer revisão** com os motivos visíveis — o sistema nunca "adivinha" silenciosamente. Documentos sem data viram **Data não encontrada**, nunca falso positivo. **Clicando em qualquer linha da tabela** abre o painel de revisão: texto extraído do documento, motivos da pontuação e correção manual de tipo/data. Correções manuais são persistidas com prioridade máxima e sobrevivem a reprocessamentos e atualizações do motor.

### Camada de IA (opcional, desligada por padrão)

Em **Configurações → IA híbrida (Claude)** é possível ativar a mesma arquitetura do Extrator de Documentos do Hub Inovare: com a sua chave da API Anthropic, o texto extraído dos documentos **incertos** (confiança abaixo de alta ou sem data encontrada) é enviado ao Claude Haiku, que devolve tipo, órgão emissor, validade, obrigação e confiança em JSON estruturado — inclusive para manuscritos e layouts exóticos que o OCR+heurística não resolvem.

Pontos de projeto: os casos claros continuam 100% locais e gratuitos; registros já em cache são refinados **sem refazer OCR**; correções manuais nunca são sobrescritas; a resposta da IA é validada (tipo fora do vocabulário vira OUTRO, data malformada vira null); concorrência limitada e retry com backoff para escalar a 2000+ arquivos; e a chave fica apenas no IndexedDB do navegador. **Atenção:** com a IA ligada, texto de documentos (que pode conter CNPJs e dados fiscais) sai da máquina para a API da Anthropic — o aviso está na própria tela de Configurações. Custo aproximado: ~US$ 1 por ~1.500 documentos incertos.

## Pipeline de extração

1. **Varredura** recursiva da pasta via File System Access API (`scanner.js`).
2. **PDF**: texto nativo via pdf.js (até 6 páginas). Sem camada de texto → **OCR multipágina** com Tesseract.js (idioma `por`, até 6 páginas, parada antecipada ao achar data ancorada).
3. **Pré-processamento de OCR** (`imagePrep.js`): correção de skew (±7°) por perfil de projeção; páginas giradas (90°/180°/270°) são detectadas pela confiança do Tesseract e corrigidas.
4. **OCR paralelo**: pool real de workers do Tesseract (nº de núcleos − 1, máx. 4).
5. **DOCX** via mammoth.js; **XLSX/XLS/CSV** via SheetJS.
6. **Classificação + confiança** (`parser.js`, `confidence.js`) e status (`utils.js`), com obrigação associada por tipo ("Emitir nova CND", "Renovar alvará...").
7. Cache em IndexedDB por hash; registros de esquema antigo são reprocessados automaticamente (`RECORD_SCHEMA_VERSION`).

Arquivos problemáticos (PDF com senha, corrompidos, ilegíveis) **não travam a varredura**: entram na tabela classificados pelo nome do arquivo, com confiança baixa e motivo, e ficam registrados na aba Logs com caminho e etapa.

## Testes

O app roda sem npm; o `package.json` existe apenas para os testes.

```
npm install
npm test
```

Cobrem: extração/priorização de datas, classificação de tipo (incl. nomes com `_`), motor de confiança, condição de parada do OCR multipágina (caso "validade na página 3") e o pool de workers (com Tesseract simulado). Deskew e detecção de orientação dependem de canvas e são validados manualmente no navegador.

## Limitações conhecidas

- **Navegador**: exige File System Access API — Chrome ou Edge. Firefox e Safari não suportam seleção de pastas.
- **Formatos não suportados**: `.msg`, `.eml`, `.doc`, `.rtf`, `.odt` não têm extração confiável no browser. Não são ignorados em silêncio: cada um vira uma linha "Ignorado" na aba Logs.
- **PDFs com senha** não podem ser lidos (são sinalizados individualmente).
- **OCR**: digitalizações muito degradadas (baixa resolução, manchas, carimbos sobre o texto) podem sair ilegíveis mesmo com deskew — esses casos caem em "Requer revisão" em vez de gerar dados errados.
- **Nome da empresa** é o nome da subpasta (com a formatação original); não há normalização para razão social.
- **Validade**: só as 6 primeiras páginas de cada PDF são examinadas (`CONFIG.OCR_MAX_PAGES`).
"# Document-guardian" 
