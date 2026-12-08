# Improvement Priorities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implement the four **(priority)** items of issue #2: offline parser tests, search filters (sort, price range, Prime-only, department), product variants with their ASINs, and one browser shared across tool calls, with `get-product-details` taking several ASINs on top of it.

**Architecture:** Page parsing moves out of `src/products.ts` into two pure modules (`src/productPage.ts` and `src/searchPage.ts`). They take an HTML string and the domain, and tests run them on saved pages. Search filters become URL parameters plus a filter and sort applied to the parsed results, because Amazon doesn't always apply its own filters. Variants are read from the variation JSON that Amazon embeds in the product page. A small browser pool (`src/browserPool.ts`) replaces the launch-per-call `createBrowserAndPage()`.

**Tech Stack:** TypeScript 5 (ESM, `module: Node16`), Puppeteer 26, Cheerio 1, Zod 4, `@modelcontextprotocol/sdk`, and Node's built-in test runner (`node:test`, `node:assert/strict`).

**Spec:** GitHub issue #2, "Improvement ideas: search, product details, speed and tests" (https://github.com/fabiosouzajr/mcp-server-amazon-br/issues/2). This plan covers the items marked **(priority)**, plus the multi-ASIN `get-product-details` that the browser-reuse item says "would build on it".

## Global Constraints

- Node.js 22.12 or later. Add no runtime or dev dependencies. Tests use only `node:test` and `node:assert/strict`.
- Server code logs only with `console.error`. stdout carries the MCP protocol.
- Relative imports in `src/` end in `.js` (`module: Node16`).
- Keep Amazon's text in the page language. Don't translate labels or values.
- Committed fixtures contain no account name, delivery address or city, customer ID, `amzn1.account.…` ID or session ID. Fixtures are produced only with `scripts/make-fixture.mjs` (Task 1).
- Work on a branch (e.g. `improvement-priorities`), not `main`. The PR targets `fabiosouzajr/mcp-server-amazon-br` `main`, not upstream `rigwild`.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Values checked live on amazon.com.br on 2026-12-08:
  - Prime filter: `rh=p_85:19171728011`. It only appears when logged in.
  - Sort `s=`: `price-asc-rank`, `price-desc-rank`, `review-rank`, `date-desc-rank`, `exact-aware-popularity-rank`, `relevanceblender`.
  - Price range: `low-price=<int>&high-price=<int>`, in currency units.
  - Department: `i=<alias>`. An `rh=` filter is ignored when `i=` is set without a category node.
- Test command: `npm test`, defined as `tsc && node --test "build/**/*.spec.js"`. Spec files are `src/*.spec.ts`. The live scripts `src/amazon.*.test.ts` stay as they are and are not part of `npm test`.

## Review Focus

1. **Cookies refreshed on disk while the server runs** (`update-amazon-mcp.ps1`): the next tool call should use the new cookies, not fail with a login error from the long-lived browser. Covered by the pool's `isStale` test in Task 5.
2. **Chrome closed or crashed between calls:** the next call should launch a new browser instead of failing with "Target closed" until restart. Covered by the disconnect test in Task 5.
3. **Claude Desktop quits:** the server process should exit and leave no headless Chrome behind. Covered by the `closeOnExit` test in Task 5.
4. **`minPrice` greater than `maxPrice`:** the call should return a clear error, not an empty result list. Covered by the `buildSearchUrl` test in Task 3.
5. **Price filter on Brazilian prices and missing prices:** `R$ 1.169,09` should parse as 1169.09, not 1.169. A result with no price should be left out when a range is given. Covered by the `parsePrice` and `refineSearchResults` tests in Task 3.

---

### Task 1: Offline test harness, fixtures and product page parser

**Files:**
- Modify: `src/config.ts` (drop the import-time `AMAZON_COOKIES` constant)
- Modify: `src/utils.ts:35-50` (read cookies through `getAmazonCookies()`)
- Create: `src/productPage.ts` (the parsing half of `src/products.ts:47-278`)
- Modify: `src/products.ts` (`getProductDetails` calls the new parser)
- Create: `scripts/make-fixture.mjs`
- Create: `test/fixtures/product-monitor-br.html`, `test/fixtures/product-book-br.html`, `test/fixtures/product-variants-br.html`, `test/fixtures/search-monitor-br.html`
- Create: `src/productPage.spec.ts`
- Modify: `package.json` (`test` script), `CLAUDE.md` ("Testing Approach"), `README.md` ("Changes in this fork")

**Interfaces:**
- Produces:
  - `config.ts`: `export type AmazonCookie` (the current inline cookie type), `export function getAmazonCookies(): AmazonCookie[]` (reads `amazonCookies.json` on every call), `getAmazonDomain(): string` (unchanged, now calls `getAmazonCookies()`).
  - `productPage.ts`: `export interface ProductDetailsData` (today's `ProductDetails['data']`), `export function parseProductDetailsPage(html: string, asin: string, domain: string): ProductDetailsData` (synchronous, no file or network access), `export function cleanText(text: string): string`.
  - `products.ts`: `ProductDetails = { data: ProductDetailsData; mainImageBase64?: string }`. Mock-image loading stays in `getProductDetails`.
  - Fixture paths above, used by Tasks 2 to 4.

- [ ] **Step 1: Make cookies lazy**

Importing `config.ts` currently throws when `amazonCookies.json` is missing, which blocks any offline test. Replace the `AMAZON_COOKIES` constant with `getAmazonCookies()`, and update `getAmazonDomain()` and `createBrowserAndPage()` to call it. A missing cookies file then fails at the first tool call with the same message as today, instead of at startup.

- [ ] **Step 2: Write `scripts/make-fixture.mjs`**

Usage: `node scripts/make-fixture.mjs <in> <out> [<in> <out> ...]`. The script uses Cheerio and runs these rules over all pairs in one run:

1. Collect private terms from every input:
   - the name after `Olá, ` / `Hello, ` in `#nav-link-accountList-nav-line-1`;
   - every word of 4 or more characters in `#glow-ingress-line1` and `#glow-ingress-line2`, except `enviar|para|deliver|update|location|atualizar|local|entrega` (case-insensitive);
   - customer IDs matched by `/"customerI[dD]"\s*:\s*"([A-Z0-9]{10,16})"/g` and `/name="customerID" value="([A-Z0-9]+)"/g`;
   - comma-separated extras from `FIXTURE_REDACT`.
   Exit 1 with "No private terms found; set FIXTURE_REDACT" if the list is empty.
2. In each page, remove `#navbar-main, #navbar, #nav-belt, #nav-main, #nav-subnav, #navFooter, #glow-ingress-block, #contextualIngressPt, #cipInsideDeliveryBlock_feature_div, style, link, svg`. Don't remove bare `header` elements, because product content may use them.
3. On the serialized HTML, replace each term (case-insensitive) with `REDACTED`. Replace `/amzn1\.account\.[A-Z0-9]+/g` with `amzn1.account.REDACTED` and `/\b\d{3}-\d{7}-\d{7}\b/g` with `000-0000000-0000000`.
4. Read each output back and exit 1, naming the file, if any term, `amzn1.account.` followed by anything other than `REDACTED`, or any session ID other than `000-0000000-0000000` remains. On success, print the number of terms redacted per file.

- [ ] **Step 3: Generate the fixtures**

The source pages are gitignored, so a worktree won't have them: read them from the main checkout's `mocks/` folder.

```bash
node scripts/make-fixture.mjs \
  <main>/mocks/getProductDetails_2026-12-08_11-16-05.html test/fixtures/product-monitor-br.html \
  <main>/mocks/getProductDetails_2026-12-08_11-16-12.html test/fixtures/product-book-br.html \
  <main>/mocks/getProductDetails_2026-12-08_11-23-44.html test/fixtures/product-variants-br.html \
  <main>/mocks/searchProducts_2026-12-08_10-44-43.html  test/fixtures/search-monitor-br.html
```
Expected: exit 0 and a non-zero term count for each product page.

- [ ] **Step 4: Write the failing test `src/productPage.spec.ts`**

Define two helpers at the top of each spec that needs them: `fixture(name)` reads `fileURLToPath(new URL(`../test/fixtures/${name}`, import.meta.url))` and `mock(name)` reads `../mocks/${name}` the same way, both as UTF-8. The specs compile to `build/`, which sits next to `test/` and `mocks/`.

```ts
test('monitor page: brand, model, seller and technical details', () => {
  const d = parseProductDetailsPage(fixture('product-monitor-br.html'), 'B0FGDK8DJM', 'amazon.com.br')
  assert.ok(d.title.startsWith('Monitor Gamer AOC AGON QUAD 27" QHD 180Hz'))
  assert.equal(d.brand, 'AOC'); assert.equal(d.manufacturer, 'AOC'); assert.equal(d.modelNumber, 'Q27G4F')
  assert.equal(d.price, 'R$1.169,09')
  assert.equal(d.soldBy, 'Amazon.com.br'); assert.equal(d.shipsFrom, 'Amazon.com.br'); assert.equal(d.availability, 'Em estoque')
  assert.deepEqual(d.reviews, { averageRating: '4,6', reviewsCount: '739' })
  assert.equal(d.technicalDetails?.['Taxa de atualização'], '180 Hz')
  assert.equal(Object.keys(d.technicalDetails!).length, 31)
  assert.equal(d.productUrl, 'https://www.amazon.com.br/-/en/gp/product/B0FGDK8DJM')
})
test('book page: authors are not reported as brand', () => {
  const d = parseProductDetailsPage(fixture('product-book-br.html'), '8595084742', 'amazon.com.br')
  assert.equal(d.title, 'O Hobbit + pôster'); assert.equal(d.brand, undefined); assert.equal(d.modelNumber, undefined)
  assert.equal(d.price, 'R$49,78'); assert.deepEqual(d.reviews, { averageRating: '4,9', reviewsCount: '39.366' })
  assert.equal(d.technicalDetails?.['Editora'], 'HarperCollins')
})
test('coffee maker page: brand and model', () => {
  const d = parseProductDetailsPage(fixture('product-variants-br.html'), 'B0CY2Z1KPS', 'amazon.com.br')
  assert.equal(d.brand, 'Oster'); assert.equal(d.modelNumber, 'OCAF900'); assert.equal(d.price, 'R$497,92')
})
test('upstream sneaker mock (English layout)', () => {
  const d = parseProductDetailsPage(mock('getProductDetails.html'), 'B0F2255HFW', 'amazon.com')
  assert.equal(d.brand, 'SAGUARO'); assert.equal(d.price, '€41.39'); assert.equal(d.soldBy, 'Baostyleshop')
  assert.equal(d.shipsFrom, 'Amazon'); assert.equal(d.availability, 'In stock')
  assert.deepEqual(d.reviews, { averageRating: '4.5', reviewsCount: '5366' })
})
```

- [ ] **Step 5: Add the `test` script and run it to confirm it fails**

`package.json` → `"test": "tsc && node --test \"build/**/*.spec.js\""`.
Run: `npm test`. Expected: tsc error, because `./productPage.js` has no export `parseProductDetailsPage`.

- [ ] **Step 6: Implement `parseProductDetailsPage` in `src/productPage.ts`**

Move `extractProductDetailsPageData`, `cleanText`, `extractTechnicalDetails` and `extractManufacturerContent` out of `products.ts` without changing their logic. The new function loads Cheerio from `html`, takes `domain` from its parameter instead of `getAmazonDomain()`, and returns the data object. `getProductDetails` keeps the page fetch and the mock image read, and calls `parseProductDetailsPage(html, asin, getAmazonDomain())`.

- [ ] **Step 7: Run the tests and confirm they pass**

Run: `npm test`. Expected: `# pass 4`, `# fail 0`. In a fresh worktree there is no `amazonCookies.json` (it is gitignored), so a pass there also proves the parsers load without cookies. Don't rename or move the main checkout's cookie file to check this.

- [ ] **Step 8: Document it**

In `CLAUDE.md`, under "Testing Approach", replace "No formal test suite exists" with: `npm test` runs the offline parser tests on `test/fixtures/` and `mocks/`, new fixtures come only from `scripts/make-fixture.mjs`, and the `src/amazon.*.test.ts` scripts are live checks. Add a README bullet under "Changes in this fork": **Offline tests**.

- [ ] **Step 9: Commit**

```bash
git add src/config.ts src/utils.ts src/products.ts src/productPage.ts src/productPage.spec.ts scripts/make-fixture.mjs test/fixtures package.json CLAUDE.md README.md
git commit -m "Add offline parser tests on scrubbed amazon.com.br pages"
```

---

### Task 2: Search results parser on its own, with tests

**Files:**
- Create: `src/searchPage.ts` (the parsing half of `src/products.ts:280-477`)
- Modify: `src/products.ts` (`searchProducts`)
- Create: `src/searchPage.spec.ts`

**Interfaces:**
- Consumes: `test/fixtures/search-monitor-br.html` and `cleanText` (Task 1).
- Produces: `export interface ProductSearchResult` (moved unchanged), `export function parseSearchResultsPage(html: string, domain: string): ProductSearchResult[]`. It returns every result on the page, with no limit. `products.ts` adds `export const MAX_SEARCH_RESULTS = 20` and applies `.slice(0, MAX_SEARCH_RESULTS)` in `searchProducts`.

- [ ] **Step 1: Write the failing test `src/searchPage.spec.ts`**

`norm = (s?: string) => s?.replace(/\s/g, ' ')` handles the no-break space after `R$`.

```ts
test('amazon.com.br monitor search', () => {
  const r = parseSearchResultsPage(fixture('search-monitor-br.html'), 'amazon.com.br')
  assert.equal(r.length, 62)
  assert.equal(r.filter(p => p.isSponsored).length, 14)
  assert.equal(r.filter(p => p.isPrimeEligible).length, 42)
  assert.equal(r[0].asin, 'B0FGDKYGFS'); assert.equal(r[0].isSponsored, true)
  assert.equal(r[0].title, 'Monitor AOC 27" 4K IPS 106% NTSC 97% DCI-P3 Speakers U27B3A')
  assert.equal(norm(r[0].price), 'R$ 920,55'); assert.equal(r[0].reviews?.averageRating, '4,4 de 5 estrelas')
  assert.equal(r[0].productUrl, 'https://www.amazon.com.br/-/en/gp/product/B0FGDKYGFS')
  assert.equal(r[5].asin, 'B0DTW5RSV4'); assert.equal(r[5].isPrimeEligible, false)
  assert.equal(r[6].asin, 'B0FGDK8DJM'); assert.equal(r[6].isSponsored, false); assert.equal(norm(r[6].price), 'R$ 1.169,09')
})
test('upstream English search mock', () => {
  const r = parseSearchResultsPage(mock('searchProducts.html'), 'amazon.com')
  assert.equal(r.length, 60)
  assert.equal(r[0].isSponsored, true); assert.ok(!r[0].title.startsWith('Sponsored Ad'))
})
```

- [ ] **Step 2: Run it to confirm it fails**

Run: `npm test`. Expected: tsc error, because `./searchPage.js` doesn't exist.

- [ ] **Step 3: Implement `parseSearchResultsPage` in `src/searchPage.ts`**

Move `extractSearchResultsPageData` and `extractSearchResultSingleProductData` without changing their logic, except: drop the 20-item slice, and take `domain` from the parameter.

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npm test`. Expected: `# fail 0`.

- [ ] **Step 5: Commit**

```bash
git add src/searchPage.ts src/searchPage.spec.ts src/products.ts
git commit -m "Move search result parsing into a tested module"
```

---

### Task 3: Search sort, price range, Prime-only and department

**Files:**
- Modify: `src/searchPage.ts`, `src/searchPage.spec.ts`
- Modify: `src/products.ts` (`searchProducts`)
- Modify: `src/index.ts` (`search-products` tool)
- Modify: `CLAUDE.md` (tool list), `README.md`

**Interfaces:**
- Consumes: `ProductSearchResult`, `parseSearchResultsPage` (Task 2), `MAX_SEARCH_RESULTS`.
- Produces, in `searchPage.ts`:
  - `export const SEARCH_SORTS = ['relevance', 'price-asc', 'price-desc', 'rating', 'newest', 'best-sellers'] as const` and `export type SearchSort = (typeof SEARCH_SORTS)[number]`
  - `export const SEARCH_DEPARTMENTS = { … } as const` (alias to label, table below) and `export type SearchDepartment = keyof typeof SEARCH_DEPARTMENTS`
  - `export interface SearchOptions { sort?: SearchSort; minPrice?: number; maxPrice?: number; primeOnly?: boolean; department?: SearchDepartment }`
  - `export function buildSearchUrl(domain: string, searchTerm: string, options?: SearchOptions): string`
  - `export function parsePrice(text: string | undefined): number | undefined`
  - `export function refineSearchResults(results: ProductSearchResult[], options?: SearchOptions): ProductSearchResult[]`
- `products.ts`: `searchProducts(searchTerm: string, options: SearchOptions = {}): Promise<ProductSearchResult[]>`.

Sort to `s=` value: `relevance` sets no parameter, `price-asc` → `price-asc-rank`, `price-desc` → `price-desc-rank`, `rating` → `review-rank`, `newest` → `date-desc-rank`, `best-sellers` → `exact-aware-popularity-rank`.

`SEARCH_DEPARTMENTS`, copied from the amazon.com.br search dropdown: `appliances` Eletrodomésticos, `automotive` Automotivo, `baby` Bebês, `beauty` Beleza, `computers` Computadores e Informática, `electronics` Eletrônicos, `fashion` Roupas, Calçados e Joias, `furniture` Móveis e Decoração, `garden` Jardim e Piscina, `grocery` Alimentos e Bebidas, `hi` Ferramentas e Materiais de Construção, `home` Casa, `hpc` Saúde e Cuidados Pessoais, `industrial` Industrial, `kitchen` Cozinha, `mi` Instrumentos Musicais, `office-products` Material para Escritório e Papelaria, `pets` Pet Shop, `sporting` Esportes e Aventura, `stripbooks` Livros, `toys` Brinquedos e Jogos, `videogames` Games.

`buildSearchUrl` rules:
- Build the query with `URLSearchParams`, in the order `k`, `i`, `s`, `low-price`, `high-price`, `rh`.
- `low-price` is `Math.floor(minPrice)` and `high-price` is `Math.ceil(maxPrice)`.
- Add `rh=p_85:<node>` only when `primeOnly`, no `department`, and the domain is in `PRIME_NODES = { 'amazon.com.br': '19171728011' }`.
- Throw `Error('minPrice cannot be greater than maxPrice.')` when both prices are set and `minPrice > maxPrice`.

`parsePrice` algorithm: keep digits, `.` and `,`. If the string ends in `[.,]\d{1,2}`, that last separator is the decimal point. Every other separator is a thousands separator. Return `undefined` when no digits are left.

`refineSearchResults` applies these steps in order, without changing Amazon's order except where step 3 says so:
1. With `primeOnly`, keep only results where `isPrimeEligible` is true.
2. With `minPrice` or `maxPrice`, keep only results whose parsed price is inside the range, bounds included. Drop results without a price.
3. With `sort` `price-asc` or `price-desc`, stable-sort by parsed price and put unpriced results last.

`searchProducts` calls `buildSearchUrl` first, before mock mode and before the browser, so bad options fail fast. It then runs parse, refine and `.slice(0, MAX_SEARCH_RESULTS)` in that order.

- [ ] **Step 1: Write the failing tests (append to `src/searchPage.spec.ts`)**

```ts
const BR = 'https://www.amazon.com.br/s?k=monitor+gamer'
test('buildSearchUrl: plain term', () => assert.equal(buildSearchUrl('amazon.com.br', 'monitor gamer'), BR))
test('buildSearchUrl: department, sort and range', () => assert.equal(
  buildSearchUrl('amazon.com.br', 'monitor gamer', { department: 'computers', sort: 'price-asc', minPrice: 600, maxPrice: 800 }),
  `${BR}&i=computers&s=price-asc-rank&low-price=600&high-price=800`))
test('buildSearchUrl: decimal bounds are widened', () => assert.equal(
  buildSearchUrl('amazon.com.br', 'monitor gamer', { minPrice: 99.9, maxPrice: 200.1 }), `${BR}&low-price=99&high-price=201`))
test('buildSearchUrl: relevance adds no sort', () => assert.equal(buildSearchUrl('amazon.com.br', 'monitor gamer', { sort: 'relevance' }), BR))
test('buildSearchUrl: Prime filter on amazon.com.br', () => assert.equal(
  buildSearchUrl('amazon.com.br', 'monitor gamer', { primeOnly: true }), `${BR}&rh=p_85%3A19171728011`))
test('buildSearchUrl: no Prime rh with a department or an unknown domain', () => {
  assert.equal(buildSearchUrl('amazon.com.br', 'monitor gamer', { primeOnly: true, department: 'computers' }), `${BR}&i=computers`)
  assert.equal(buildSearchUrl('amazon.com', 'monitor gamer', { primeOnly: true }), 'https://www.amazon.com/s?k=monitor+gamer')
})
test('buildSearchUrl: encodes accents and ampersands', () =>
  assert.equal(buildSearchUrl('amazon.com.br', 'café & chá'), 'https://www.amazon.com.br/s?k=caf%C3%A9+%26+ch%C3%A1'))
test('buildSearchUrl: rejects minPrice above maxPrice', () =>
  assert.throws(() => buildSearchUrl('amazon.com.br', 'x', { minPrice: 900, maxPrice: 100 }), /minPrice cannot be greater than maxPrice/))

test('parsePrice', () => {
  assert.equal(parsePrice('R$ 1.169,09'), 1169.09); assert.equal(parsePrice('R$ 920,55'), 920.55)
  assert.equal(parsePrice('R$49,78'), 49.78); assert.equal(parsePrice('R$ 12.434,39'), 12434.39)
  assert.equal(parsePrice('R$ 1.519'), 1519); assert.equal(parsePrice('€41.39'), 41.39); assert.equal(parsePrice('$1,299.00'), 1299)
  assert.equal(parsePrice(''), undefined); assert.equal(parsePrice(undefined), undefined); assert.equal(parsePrice('Grátis'), undefined)
})

// helper in the spec, not production code:
// item(asin: string, price?: string, prime = true): ProductSearchResult
//   => ({ asin, title: asin, isSponsored: false, price, isPrimeEligible: prime })
test('refineSearchResults: range is inclusive and drops unpriced results', () => assert.deepEqual(
  refineSearchResults([item('A', 'R$ 599,99'), item('B', 'R$ 600,00'), item('C'), item('D', 'R$ 800,00'), item('E', 'R$ 1.169,09')],
    { minPrice: 600, maxPrice: 800 }).map(r => r.asin), ['B', 'D']))
test('refineSearchResults: Prime only', () => assert.deepEqual(
  refineSearchResults([item('A', 'R$ 1,00', false), item('B', 'R$ 1,00')], { primeOnly: true }).map(r => r.asin), ['B']))
test('refineSearchResults: price sorts are stable, unpriced last', () => {
  const list = [item('A', 'R$ 970,89'), item('B'), item('C', 'R$ 582,92'), item('D', 'R$ 582,92')]
  assert.deepEqual(refineSearchResults(list, { sort: 'price-asc' }).map(r => r.asin), ['C', 'D', 'A', 'B'])
  assert.deepEqual(refineSearchResults(list, { sort: 'price-desc' }).map(r => r.asin), ['A', 'C', 'D', 'B'])
  assert.deepEqual(refineSearchResults(list, { sort: 'rating' }).map(r => r.asin), ['A', 'B', 'C', 'D'])
})
test('refineSearchResults on the monitor page, Prime only', () => {
  const r = refineSearchResults(parseSearchResultsPage(fixture('search-monitor-br.html'), 'amazon.com.br'), { primeOnly: true })
  assert.equal(r.length, 42); assert.ok(r.every(p => p.isPrimeEligible))
})
```

- [ ] **Step 2: Run them to confirm they fail**

Run: `npm test`. Expected: tsc errors about missing exports `buildSearchUrl`, `parsePrice` and `refineSearchResults`.

- [ ] **Step 3: Implement `buildSearchUrl`, `parsePrice`, `refineSearchResults` and the new `searchProducts(searchTerm, options)`**

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npm test`. Expected: `# fail 0`.

- [ ] **Step 5: Add the options to the `search-products` tool in `src/index.ts`**

Add these optional Zod fields: `sort: z.enum(SEARCH_SORTS)`, `minPrice: z.number().nonnegative()`, `maxPrice: z.number().nonnegative()`, `primeOnly: z.boolean()` and `department: z.enum(Object.keys(SEARCH_DEPARTMENTS) as [SearchDepartment, ...SearchDepartment[]])`.

- The `department` description lists `alias (label)` pairs, generated from `SEARCH_DEPARTMENTS`.
- The price descriptions say "in the store's currency, e.g. 600 for R$ 600".
- Pass the options to `searchProducts`.
- When filters were given, the empty-result message becomes `No products found for search term "<term>" with the given filters.`

- [ ] **Step 6: Build and run a live check**

Run `npm run build`, then a scratch script that calls `searchProducts('monitor gamer', { minPrice: 600, maxPrice: 800, sort: 'price-asc', primeOnly: true })`. This is a read-only search on the logged-in account. Expected: every result is Prime with a price between 600 and 800, in ascending order.

- [ ] **Step 7: Document it and commit**

In `CLAUDE.md`, update the `search-products` line to mention the new options. Add a README bullet under "Changes in this fork": **Search filters**.

```bash
git add src/searchPage.ts src/searchPage.spec.ts src/products.ts src/index.ts CLAUDE.md README.md
git commit -m "Add sort, price range, Prime-only and department options to search"
```

---

### Task 4: Product variants with their ASINs

**Files:**
- Modify: `src/productPage.ts`, `src/productPage.spec.ts`
- Modify: `src/index.ts` (`get-product-details` description)
- Modify: `skills/amazon-product-research/SKILL.md`, `README.md`

**Interfaces:**
- Consumes: `parseProductDetailsPage`, `ProductDetailsData` and the fixtures from Task 1.
- Produces:

```ts
export const MAX_VARIANT_OPTIONS = 40
export interface ProductVariants {
  dimensions: string[]                      // display labels in page order, e.g. ["Size", "Colour"]
  current?: Record<string, string>          // label -> value of the page's own ASIN; absent if that ASIN is not in the data
  availableValues: Record<string, string[]> // every distinct value per label, first-seen order
  totalCount: number                        // all variants, the current one included
  options: { asin: string; values: Record<string, string> }[] // other variants, closest first, at most MAX_VARIANT_OPTIONS
}
export function extractVariants(html: string, asin: string): ProductVariants | undefined
// ProductDetailsData gains: variants?: ProductVariants  (set by parseProductDetailsPage)
```

`extractVariants` algorithm. The data comes from JSON that Amazon embeds in a page script:
1. Read `dimensionValuesDisplayData` (ASIN to an array of values) and `variationDisplayLabels` (key to label) with `/"<key>"\s*:\s*(\{[^{}]*\})/`. Read `dimensions` (keys) and `dimensionsDisplay` (labels) with `/"<key>"\s*:\s*(\[[^\[\]]*\])/`. Parse each with `JSON.parse` inside try/catch. On any failure, or with fewer than 2 ASINs, return `undefined`.
2. The label of dimension `i` is `variationDisplayLabels[dimensions[i]] ?? dimensionsDisplay?.[i] ?? dimensions[i]`. When `dimensions` is missing, use `dimensionsDisplay`.
3. The current ASIN is the page's `"currentAsin" : "<asin>"`, falling back to the `asin` argument.
4. The distance of a variant is the number of labels whose value differs from the current variant's value, or 0 for all when there is no current variant. Leave out the current ASIN, stable-sort by distance, and take the first `MAX_VARIANT_OPTIONS`.

- [ ] **Step 1: Write the failing tests (append to `src/productPage.spec.ts`)**

```ts
test('coffee maker: voltage variants', () => {
  assert.deepEqual(parseProductDetailsPage(fixture('product-variants-br.html'), 'B0CY2Z1KPS', 'amazon.com.br').variants, {
    dimensions: ['Voltage'], current: { Voltage: '110' }, availableValues: { Voltage: ['110', '220 Volts'] },
    totalCount: 2, options: [{ asin: 'B0CY2XNW25', values: { Voltage: '220 Volts' } }],
  })
})
test('sneaker: 302 variants, closest first, capped', () => {
  const v = parseProductDetailsPage(mock('getProductDetails.html'), 'B0F2255HFW', 'amazon.com').variants!
  assert.deepEqual(v.dimensions, ['Size', 'Colour']); assert.deepEqual(v.current, { Size: '38 EU', Colour: 'Beige' })
  assert.equal(v.totalCount, 302); assert.equal(v.options.length, MAX_VARIANT_OPTIONS)
  assert.deepEqual(v.options[0], { asin: 'B0DR6TDZ7Q', values: { Size: '38 EU', Colour: 'Forest Green' } })
  const differing = (o: { values: Record<string, string> }) => v.dimensions.filter(d => o.values[d] !== v.current![d]).length
  assert.ok(v.options.slice(0, 36).every(o => differing(o) === 1))
  assert.ok(v.options.every(o => o.asin !== 'B0F2255HFW'))
})
test('pages without variants', () => {
  assert.equal(parseProductDetailsPage(fixture('product-monitor-br.html'), 'B0FGDK8DJM', 'amazon.com.br').variants, undefined)
  assert.equal(parseProductDetailsPage(fixture('product-book-br.html'), '8595084742', 'amazon.com.br').variants, undefined)
})
test('current ASIN missing from the variation data', () => {
  const html = `<script>var d = { "currentAsin" : "B000000000", "dimensions" : ["color_name"],
    "variationDisplayLabels" : {"color_name":"Cor"}, "dimensionValuesDisplayData" : {"B000000001":["Azul"],"B000000002":["Preto"]} }</script>`
  assert.deepEqual(extractVariants(html, 'B000000000'), {
    dimensions: ['Cor'], current: undefined, availableValues: { Cor: ['Azul', 'Preto'] }, totalCount: 2,
    options: [{ asin: 'B000000001', values: { Cor: 'Azul' } }, { asin: 'B000000002', values: { Cor: 'Preto' } }],
  })
})
test('malformed variation data is ignored', () =>
  assert.equal(extractVariants('"dimensionValuesDisplayData" : {"B0":[oops]}', 'B0'), undefined))
```

- [ ] **Step 2: Run them to confirm they fail**

Run: `npm test`. Expected: tsc error, because `extractVariants` and `MAX_VARIANT_OPTIONS` are not exported.

- [ ] **Step 3: Implement `extractVariants`, and set `variants` in `parseProductDetailsPage`**

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npm test`. Expected: `# fail 0`.

- [ ] **Step 5: Tell Claude about variants**

- **Tool description:** add to the `get-product-details` description: "`variants` lists the other versions of the product (size, color, voltage…) with their ASINs: check it to make sure you compare the version the user means".
- **Skill:** in `skills/amazon-product-research/SKILL.md`, add one sentence: when a product has `variants`, confirm which variant the user means (for example 110 V or 220 V) and call `get-product-details` with that variant's ASIN before stating its specifications.
- **README:** add a bullet under "Changes in this fork": **Product variants**.

- [ ] **Step 6: Commit**

```bash
git add src/productPage.ts src/productPage.spec.ts src/index.ts skills/amazon-product-research/SKILL.md README.md
git commit -m "Return product variants with their ASINs"
```

---

### Task 5: One browser shared across tool calls

**Files:**
- Create: `src/browserPool.ts`, `src/browserPool.spec.ts`
- Modify: `src/utils.ts` (replace `createBrowserAndPage`)
- Modify: `src/config.ts` (`BROWSER_IDLE_MS`)
- Modify: `src/products.ts`, `src/cart.ts`, `src/orders.ts` (all six `createBrowserAndPage` call sites)
- Modify: `src/index.ts` (shutdown)
- Modify: `src/amazon.*.test.ts` (close the pool at the end of each live script)
- Modify: `README.md`

**Interfaces:**
- Produces, in `browserPool.ts`:

```ts
export interface BrowserPoolOptions {
  launch: () => Promise<Browser>
  preparePage?: (page: Page) => Promise<void>
  idleMs: number
  isStale?: () => boolean
}
export interface BrowserPool {
  withPage<T>(fn: (page: Page) => Promise<T>): Promise<T>
  close(): Promise<void>
}
export function createBrowserPool(options: BrowserPoolOptions): BrowserPool
export function closeOnExit(pool: BrowserPool, stdin: NodeJS.EventEmitter, exit: (code: number) => void): void
```

- In `config.ts`: `export const BROWSER_IDLE_MS = Number(process.env.AMAZON_BROWSER_IDLE_MS) || 300_000`.
- In `utils.ts`:
  - `launchAmazonBrowser(): Promise<Browser>`: today's launch and cookie code. It records the cookie file's `mtimeMs`.
  - `prepareAmazonPage(page: Page): Promise<void>`: the webdriver override, user agent and viewport.
  - `export const browserPool = createBrowserPool({ launch: launchAmazonBrowser, preparePage: prepareAmazonPage, idleMs: BROWSER_IDLE_MS, isStale: cookiesChangedSinceLaunch })`
  - `export const withPage = browserPool.withPage`, bound to the pool.
  - `createBrowserAndPage` is removed.

Pool behavior:
1. Concurrent calls share one in-flight launch.
2. Each call opens its own page, runs `preparePage`, runs `fn`, and closes the page in `finally`, ignoring errors from closing.
3. At the start of a call, if `browser.connected` is false or `isStale()` returns true, the pool launches a new browser. The replaced browser closes once its in-flight calls finish.
4. When no calls are in flight, an idle timer of `idleMs` starts. It is created with `unref()` and closes the browser when it fires. A new call cancels it.
5. A rejected launch is not cached: the next call launches again.
6. `close()` cancels the timer and closes the current browser.
7. `closeOnExit` registers `stdin` `'close'` and `process` `SIGINT`/`SIGTERM`. Each one awaits `pool.close()` and then calls `exit(0)`.

- [ ] **Step 1: Write the failing tests `src/browserPool.spec.ts`**

Use a fake browser instead of Chrome. `fakeBrowser()` returns `{ connected: true, closed: false, newPage: async () => fakePage(), close: async () => { closed = true; connected = false } }`, and `fakePage()` records `closed`. `launch` is a counter-wrapped function returning a new `fakeBrowser()`, and `deferred()` gives a promise you resolve by hand. Name the tests and assert exactly:

- `reuses one browser across sequential calls`: three `withPage` calls give `launches === 1`.
- `launches once for concurrent first calls`: `Promise.all` of three calls gives `launches === 1`.
- `closes the page even when the callback throws`: the call rejects with the same error, the page is closed, and the browser is not.
- `relaunches after the browser disconnects`: set `browser.connected = false` between calls, which gives `launches === 2`.
- `relaunches when stale and closes the old browser after in-flight calls`: hold call 1 on a deferred, set `isStale` to true, and run call 2. Then `launches === 2` and the old browser's `closed === false`. Resolve call 1, and the old browser's `closed === true`.
- `closes after idleMs and relaunches on the next call`: with `idleMs: 20`, wait 60 ms after a call, then the browser's `closed === true`. One more call gives `launches === 2`.
- `retries after a failed launch`: the first launch rejects, so the first call rejects and the second resolves, with `launches === 2`.
- `closeOnExit closes the pool then exits`: emitting `'close'` on an `EventEmitter` stdin calls `pool.close` once and then `exit(0)`.

- [ ] **Step 2: Run them to confirm they fail**

Run: `npm test`. Expected: tsc error, because `./browserPool.js` doesn't exist.

- [ ] **Step 3: Implement `createBrowserPool` and `closeOnExit`**

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npm test`. Expected: `# fail 0`.

- [ ] **Step 5: Switch every call site to `withPage`**

- **Call sites:** in `products.ts`, `cart.ts` and `orders.ts`, replace each `const { browser, page } = await createBrowserAndPage(); try { … } finally { await browser.close() }` with `return await withPage(async page => { … })`. The bodies stay the same.
- **Server shutdown:** in `index.ts`, call `closeOnExit(browserPool, process.stdin, process.exit)` in `main()` after `server.connect`.
- **Live scripts:** at the end of each `src/amazon.*.test.ts` main function, add `await browserPool.close()`. Otherwise the open Chrome keeps the script from exiting.

- [ ] **Step 6: Live check**

Run `npm run build`, then `node build/amazon.searchProducts.test.js`. Expected: results print and the process exits by itself.

Then start the server with `node build/index.js` and close its stdin (Ctrl+Z then Enter on Windows). Expected: the process exits, and no `chrome` process started by it is left in Task Manager.

- [ ] **Step 7: Document it and commit**

Add a README bullet under "Changes in this fork": **Shared browser**. Tool calls reuse one Chrome, which closes after `AMAZON_BROWSER_IDLE_MS` (default 5 minutes) without calls, and restarts when `amazonCookies.json` changes.

```bash
git add src/browserPool.ts src/browserPool.spec.ts src/utils.ts src/config.ts src/products.ts src/cart.ts src/orders.ts src/index.ts src/amazon.*.test.ts README.md
git commit -m "Reuse one browser across tool calls"
```

---

### Task 6: `get-product-details` for several ASINs

**Files:**
- Modify: `src/products.ts`, `src/index.ts`
- Create: `src/products.spec.ts`
- Modify: `skills/amazon-product-research/SKILL.md:12`, `CLAUDE.md` (tool list), `README.md`

**Interfaces:**
- Consumes: `getProductDetails(asin): Promise<ProductDetails>` (Task 1), with the shared pool from Task 5.
- Produces:

```ts
export const MAX_ASINS_PER_CALL = 5
export type ProductDetailsBatchItem =
  | { asin: string; data: ProductDetailsData; mainImageBase64?: string }
  | { asin: string; error: string }
export async function getProductDetailsBatch(
  asins: string[],
  fetchOne?: (asin: string) => Promise<ProductDetails>, // defaults to getProductDetails
): Promise<ProductDetailsBatchItem[]>
```

The batch fetches one ASIN after another, not in parallel, to stay gentle with Amazon's bot detection. Results keep the input order. Duplicate ASINs are fetched once, at their first position. A failed ASIN becomes `{ asin, error: err.message }` and the others still run.

- [ ] **Step 1: Write the failing tests `src/products.spec.ts`**

```ts
const ok = async (asin: string) => ({ data: { asin } as ProductDetailsData })
test('keeps input order', async () =>
  assert.deepEqual((await getProductDetailsBatch(['B', 'A'], ok)).map(i => i.asin), ['B', 'A']))
test('a failing ASIN does not stop the others', async () => {
  const r = await getProductDetailsBatch(['A', 'B', 'C'], async a => { if (a === 'B') throw new Error('not found'); return ok(a) })
  assert.deepEqual(r[1], { asin: 'B', error: 'not found' }); assert.ok('data' in r[0] && 'data' in r[2])
})
test('duplicates are fetched once', async () => {
  let calls = 0
  const r = await getProductDetailsBatch(['A', 'A', 'B'], async a => { calls++; return ok(a) })
  assert.equal(calls, 2); assert.deepEqual(r.map(i => i.asin), ['A', 'B'])
})
```

- [ ] **Step 2: Run them to confirm they fail**

Run: `npm test`. Expected: tsc error, because `getProductDetailsBatch` is not exported.

- [ ] **Step 3: Implement `getProductDetailsBatch`**

- [ ] **Step 4: Run the tests and confirm they pass**

Run: `npm test`. Expected: `# fail 0`.

- [ ] **Step 5: Change the tool to take `asins`**

- **Schema:** replace the `asin` parameter in `src/index.ts` with `asins: z.array(z.string().length(10, { message: 'ASIN must be a 10-character string.' })).min(1).max(MAX_ASINS_PER_CALL)`. Its description: "1 to 5 ASINs. Pass the whole shortlist in one call when comparing products".
- **Output:** a text block with `JSON.stringify(items, null, 2)`, where each item has `mainImageBase64` left out. After it, one `image` block for each item that has `mainImageBase64`.
- **Tool description:** add "accepts up to 5 ASINs".

- [ ] **Step 6: Update the skill and docs**

- **Skill:** in `SKILL.md` line 12, replace "Each call opens a browser and takes several seconds, so…" with: `get-product-details` takes up to 5 ASINs per call, so shortlist 3 to 5 candidates from the search results and fetch them in one call.
- **CLAUDE.md:** in the tool list, `get-product-details` gets "(1–5 ASINs)".
- **README:** add a bullet under "Changes in this fork": **Several products per call**.

- [ ] **Step 7: Live check**

Run `npm run build`, then a scratch script that calls `getProductDetailsBatch(['B0FGDK8DJM', 'B0CY2Z1KPS', 'B0CY2XNW25'])` and closes the pool. Expected: three items with data, and in the log a single "Set Amazon cookies" line, meaning one browser launch.

- [ ] **Step 8: Commit**

```bash
git add src/products.ts src/products.spec.ts src/index.ts skills/amazon-product-research/SKILL.md CLAUDE.md README.md
git commit -m "Let get-product-details fetch several ASINs in one call"
```
