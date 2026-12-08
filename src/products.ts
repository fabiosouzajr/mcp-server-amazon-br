import { fileURLToPath } from 'node:url'
import * as cheerio from 'cheerio'
import fs from 'fs'
import puppeteer from 'puppeteer'
import { USE_MOCKS, EXPORT_LIVE_SCRAPING_FOR_MOCKS, getAmazonDomain } from './config.js'
import { createBrowserAndPage, getTimestamp, throwIfNotLoggedIn } from './utils.js'

const __dirname = fileURLToPath(new URL('.', import.meta.url))

// ##################################
// Product Details
// ##################################

interface ProductDetails {
  data: {
    asin: string
    productUrl: string
    title: string
    brand?: string
    manufacturer?: string
    modelNumber?: string
    price: string
    canUseSubscribeAndSave: boolean
    availability?: string
    soldBy?: string
    shipsFrom?: string
    /** Rows of the "Technical details" / "Product information" section, label to value, in the page's language */
    technicalDetails?: Record<string, string>
    description: {
      overview?: string
      features?: string
      facts?: string
      brandSnapshot?: string
      productDescription?: string
      /** The "From the manufacturer" (A+) section: its text and image captions, shortened */
      fromTheManufacturer?: string
    }
    reviews: {
      averageRating?: string
      reviewsCount?: string
    }
    mainImageUrl?: string
  }
  mainImageBase64?: string
}

export async function getProductDetails(asin: string): Promise<ProductDetails> {
  if (!asin || asin.length !== 10) {
    throw new Error('Invalid ASIN provided. ASIN should be a 10-character string.')
  }

  let html: string
  if (USE_MOCKS) {
    console.error('[INFO][get-product-details] Fetching product details from mocks')
    const mockPath = `${__dirname}/../mocks/getProductDetails.html`
    html = fs.readFileSync(mockPath, 'utf-8')
  } else {
    const domain = getAmazonDomain()
    const url = `https://www.${domain}/-/en/gp/product/${asin}`
    console.error(`[INFO][get-product-details] Fetching product details from ${url}`)

    const { browser, page } = await createBrowserAndPage()

    try {
      // Navigate to the product page
      await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 })

      // Handle login if needed
      await throwIfNotLoggedIn(page)

      // Wait for the product page to load
      try {
        await page.waitForSelector('#productTitle', { timeout: 10000 })
      } catch (e) {
        throw new Error('[INFO][get-product-details] Could not find product title. The product may not exist or be accessible.')
      }

      if (EXPORT_LIVE_SCRAPING_FOR_MOCKS) {
        // Export the main product content to a mock file
        const timestamp = getTimestamp()
        const mockPath = `${__dirname}/../mocks/getProductDetails_${timestamp}.html`
        const productHtml = await page.content()
        fs.writeFileSync(mockPath, productHtml)
        console.error(`[INFO][get-product-details] Exported product page HTML to ${mockPath}`)
      }

      // Get the HTML content after JavaScript execution
      html = await page.content()
    } finally {
      await browser.close()
    }
  }

  const $ = cheerio.load(html)
  return extractProductDetailsPageData($, asin)
}

export async function extractProductDetailsPageData($: cheerio.CheerioAPI, asin: string): Promise<ProductDetails> {
  // Extract product title
  const title = $('span#productTitle').text().trim()

  // Extract price information
  let price = ''
  let canUseSubscribeAndSave: ProductDetails['data']['canUseSubscribeAndSave'] = false

  // Check if it's a subscribe and save product
  const subscriptionPrice = $('#subscriptionPrice .a-price .a-offscreen').prop('innerText')?.trim()
  if (subscriptionPrice) {
    price = subscriptionPrice
    canUseSubscribeAndSave = true
  } else {
    // Use regular price
    price = $('.priceToPay').text().trim()
  }

  // Extract description sections
  const description: ProductDetails['data']['description'] = {}

  const overview = $('#productOverview_feature_div').prop('innerText')?.trim()
  if (overview) description.overview = overview

  const features = $('#featurebullets_feature_div').prop('innerText')?.trim()
  if (features) description.features = features

  const facts = $('#productFactsDesktop_feature_div').prop('innerText')?.trim()
  if (facts) description.facts = facts

  // Hidden screen-reader hints ("Brief content visible, double tap to read full content.") precede the brand box
  const $brandSnapshot = $('#brandSnapshot_feature_div').clone()
  $brandSnapshot.find('.a-hidden').remove()
  const brandSnapshot = cleanText($brandSnapshot.prop('innerText') || '')
  if (brandSnapshot) description.brandSnapshot = brandSnapshot

  // Inline scripts in these sections would otherwise leak into their text
  $('#prodDetails, #detailBullets_feature_div, #availability, #productDescription').find('script, style').remove()

  const productDescription = cleanText($('#productDescription').text())
  if (productDescription) description.productDescription = productDescription

  const fromTheManufacturer = extractManufacturerContent($)
  if (fromTheManufacturer) description.fromTheManufacturer = fromTheManufacturer

  const technicalDetails = extractTechnicalDetails($)
  const findDetail = (labels: RegExp) => Object.entries(technicalDetails).find(([label]) => labels.test(label))?.[1]

  const modelNumber = findDetail(/^(número do modelo|item model number|model number|número da peça|part number)$/i)
  const manufacturer = findDetail(/^(fabricante|manufacturer)$/i)
  // The byline reads like "Visite a loja AOC", "Visit the AOC Store" or "Marca: AOC".
  // On books it lists the authors instead, which is not a brand.
  const bylineBrand = cleanText($('#bylineInfo').text())
    .match(/^(?:visite a loja|visit the|marca:|brand:)\s*(.+?)(?:\s+store)?$/i)?.[1]
  const brand = findDetail(/^(nome da marca|marca|brand|brand name)$/i) || bylineBrand

  const availability = cleanText($('#availability').text()) || undefined
  const offerText = (feature: string) =>
    cleanText($(`#${feature}InfoFeature_feature_div .offer-display-feature-text-message`).first().text()) || undefined
  const soldBy = offerText('merchant')
  const shipsFrom = offerText('fulfiller') || soldBy

  // Extract reviews information
  const reviews: ProductDetails['data']['reviews'] = {}

  const averageRating = $('#averageCustomerReviews span.a-size-small.a-color-base').first().text().trim()
  if (averageRating) reviews.averageRating = averageRating

  const reviewsCountElement = $('#acrCustomerReviewLink span')
  const reviewsCount = reviewsCountElement.attr('aria-label')
  if (reviewsCount)
    reviews.reviewsCount = reviewsCount
      .replace(/\s+.*$/g, '')
      .replace(/,/g, '')
      .trim()

  // Extract main product image
  const mainImageUrl = $('#main-image-container img.a-dynamic-image').attr('src')
  // Download the image and convert to base64
  let mainImageBase64: ProductDetails['mainImageBase64'] = undefined
  if (mainImageUrl) {
    if (USE_MOCKS) {
      console.error('[INFO][get-product-details] Downloading product main image from mocks')
      const mockPath = `${__dirname}/../mocks/getProductDetails_image_base64.txt`
      mainImageBase64 = fs.readFileSync(mockPath, 'utf-8')
    } else {
      // FIXME: This is not supported yet by Claude Desktop client!! Uncomment when they implement it
      // console.error(`[INFO][get-product-details] Downloading main image from ${mainImageUrl}`)
      // mainImageBase64 = await downloadImageAsBase64(mainImageUrl)
      // if (EXPORT_LIVE_SCRAPING_FOR_MOCKS) {
      //   const timestamp = getTimestamp()
      //   const mockPath = `${__dirname}/../mocks/getProductDetails_image_base64_${timestamp}.txt`
      //   fs.writeFileSync(mockPath, mainImageBase64)
      //   console.error(`[INFO][get-product-details] Exported main image base64 to ${mockPath}`)
      // }
    }
  }

  console.error(
    `[INFO][get-product-details] Extracted product: ASIN: ${asin}, ${title}, Price: ${price}, Can use subscribe and save: ${canUseSubscribeAndSave}, Reviews: ${reviews.averageRating} (${reviews.reviewsCount} reviews), Main image URL: ${mainImageUrl}`
  )

  return {
    data: {
      asin,
      productUrl: `https://www.${getAmazonDomain()}/-/en/gp/product/${asin}`,
      title,
      brand,
      manufacturer,
      modelNumber,
      price,
      canUseSubscribeAndSave,
      availability,
      soldBy,
      shipsFrom,
      technicalDetails: Object.keys(technicalDetails).length > 0 ? technicalDetails : undefined,
      description,
      reviews,
      mainImageUrl,
    },
    mainImageBase64,
  }
}

function cleanText(text: string): string {
  // Amazon wraps the label separators in left-to-right and right-to-left marks
  return text
    .replace(/[‎‏]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Already returned elsewhere, or not a product detail */
const SKIPPED_DETAIL_LABELS = /^(asin|avaliações d(e|os) clientes|customer reviews)$/i
const MAX_DETAIL_VALUE_LENGTH = 300

function extractTechnicalDetails($: cheerio.CheerioAPI): Record<string, string> {
  const details: Record<string, string> = {}
  const add = (rawLabel: string, rawValue: string) => {
    const label = cleanText(rawLabel).replace(/\s*:$/, '')
    const value = cleanText(rawValue).replace(/^:\s*/, '')
    if (!label || !value || SKIPPED_DETAIL_LABELS.test(label) || label in details) return
    details[label] = value.length > MAX_DETAIL_VALUE_LENGTH ? `${value.slice(0, MAX_DETAIL_VALUE_LENGTH)}…` : value
  }

  // Table layout, used on amazon.com.br and for electronics: <tr><th>label</th><td>value</td></tr>
  $('#prodDetails tr, [id^="productDetails_"] tr').each((_, row) => {
    add($(row).find('th').first().text(), $(row).find('td').first().text())
  })

  // List layout: <span class="a-list-item"><span class="a-text-bold">Label :</span> value</span>
  $('#detailBullets_feature_div li > span.a-list-item').each((_, item) => {
    const $label = $(item).children('span.a-text-bold').first()
    if ($label.length === 0) return
    const label = cleanText($label.text())
    const text = cleanText($(item).text())
    add(label, text.startsWith(label) ? text.slice(label.length) : text)
  })

  return details
}

const MAX_MANUFACTURER_CONTENT_LENGTH = 4000

/** The "From the manufacturer" (A+) section is mostly images, so their captions carry much of its content */
function extractManufacturerContent($: cheerio.CheerioAPI): string | undefined {
  const $aplus = $('#aplus').first()
  if ($aplus.length === 0) return undefined

  // Images inside <noscript> are kept as raw markup, so read the captions from the HTML itself
  const captions = new Set<string>()
  for (const match of ($aplus.html() || '').matchAll(/\balt="([^"]*)"/g)) {
    const caption = cleanText($('<div>').html(match[1]).text())
    if (caption) captions.add(caption)
  }

  const $text = $aplus.clone()
  // Embedded video players add their control labels to the text
  $text.find('noscript, script, style, img, video, [class*="vjs-"], [class*="vse-"]').remove()
  const text = cleanText($text.text())

  const content = [text, captions.size > 0 ? `Image captions: ${[...captions].join(' | ')}` : '']
    .filter(Boolean)
    .join('\n')
  if (!content) return undefined
  return content.length > MAX_MANUFACTURER_CONTENT_LENGTH ? `${content.slice(0, MAX_MANUFACTURER_CONTENT_LENGTH)}…` : content
}

// ##################################
// Product Search
// ##################################

interface ProductSearchResult {
  asin: string
  title: string
  isSponsored: boolean
  brand?: string
  price?: string
  pricePerUnit?: string
  description?: {
    overview?: string
    features?: string
    facts?: string
    brandSnapshot?: string
  }
  reviews?: {
    averageRating?: string
    reviewCount?: string
  }
  imageUrl?: string
  isPrimeEligible: boolean
  deliveryInfo?: string
  productUrl?: string
}

export async function searchProducts(searchTerm: string): Promise<ProductSearchResult[]> {
  if (!searchTerm || searchTerm.trim().length === 0) {
    throw new Error('Search term is required and cannot be empty.')
  }

  let html: string
  if (USE_MOCKS) {
    console.error('[INFO][search-products] Fetching search results from mocks')
    const mockPath = `${__dirname}/../mocks/searchProducts.html`
    html = fs.readFileSync(mockPath, 'utf-8')
  } else {
    const domain = getAmazonDomain()
    const url = `https://www.${domain}/s?k=${encodeURIComponent(searchTerm)}`
    console.error(`[INFO][search-products] Searching for products with term "${searchTerm}" from ${url}`)

    const { browser, page } = await createBrowserAndPage()

    try {
      // Navigate to the search page
      await page.goto(url, { waitUntil: 'networkidle2', timeout: 30000 })

      // Handle login if needed
      await throwIfNotLoggedIn(page)

      // Wait for search results to load
      try {
        await page.waitForSelector('.s-search-results', { timeout: 10000 })
      } catch (e) {
        throw new Error(
          '[INFO][search-products] Could not find search results container. The search may have failed or returned no results.'
        )
      }

      if (EXPORT_LIVE_SCRAPING_FOR_MOCKS) {
        // Export the search results content to a mock file
        const timestamp = getTimestamp()
        const searchResultsHtml = await page.$eval('.s-search-results', el => el.outerHTML)
        const mockFileName = `searchProducts_${timestamp}.html`
        const mockPath = `${__dirname}/../mocks/${mockFileName}`
        fs.writeFileSync(mockPath, searchResultsHtml)
        console.error(`[INFO][search-products] Exported search results HTML to ${mockPath}`)
      }

      // Get the HTML content after JavaScript execution
      html = await page.content()
    } finally {
      await browser.close()
    }
  }

  const $ = cheerio.load(html)
  return extractSearchResultsPageData($, searchTerm)
}

function extractSearchResultsPageData($: cheerio.CheerioAPI, searchTerm: string): ProductSearchResult[] {
  const searchResults: ProductSearchResult[] = []

  // Find the search results using the actual Amazon structure
  const $productItems = $('[role="listitem"]')

  if ($productItems.length === 0) {
    console.error('[INFO][search-products] No search results found')
    return []
  }

  // Limit to first 20 items
  const limitedItems = $productItems.slice(0, 20)

  console.error(`[INFO][search-products] Found ${$productItems.length} products, processing first ${limitedItems.length}`)

  limitedItems.each((index, element) => {
    const $item = $(element)

    try {
      const productData = extractSearchResultSingleProductData($, $item)
      if (productData && productData.asin) {
        searchResults.push(productData)
        console.error(`[INFO][search-products] Extracted product ${index + 1}: ${productData.asin} - ${productData.title}`)
      }
    } catch (error) {
      console.error(`[INFO][search-products] Error extracting product ${index + 1}:`, error)
    }
  })

  console.error(`[INFO][search-products] Successfully extracted ${searchResults.length} products for search term "${searchTerm}"`)
  return searchResults
}

function extractSearchResultSingleProductData($: cheerio.CheerioAPI, $item: cheerio.Cheerio<any>): ProductSearchResult | null {
  // Extract ASIN
  const asin = $item.attr('data-asin')
  if (!asin) {
    return null
  }

  // Extract title and check if sponsored
  const titleElement = $item.find('h2[aria-label]')
  const fullTitle = titleElement.attr('aria-label') || ''
  // Ad containers carry the AdHolder class in every locale; the title prefix is translated
  const sponsoredPrefix = /^(Sponsored Ad|Anúncio patrocinado) – /
  const isSponsored = $item.hasClass('AdHolder') || sponsoredPrefix.test(fullTitle)
  const title = fullTitle.replace(sponsoredPrefix, '')

  // Extract brand
  const brand = $item.find('h2.a-size-mini span.a-size-base-plus.a-color-base').text().trim() || undefined

  // Extract price information
  const price = $item.find('span.a-price[data-a-size="xl"] > span.a-offscreen').text().trim() || undefined

  // Extract price per unit, shown as "(<price>/<unit>)". Crossed-out list prices use the same markup.
  let pricePerUnit: string | undefined
  $item.find('span.a-price[data-a-size="b"][data-a-color="secondary"]:not([data-a-strike="true"])').each((_, element) => {
    const $price = $(element)
    const unit = $price.parent().text().match(/\([^()]*\/\s*([^()/]+)\)/)?.[1]
    if (unit) {
      pricePerUnit = `${$price.children('span.a-offscreen').text().trim()}/${unit.trim()}`
      return false
    }
  })

  // Extract reviews
  const reviews: ProductSearchResult['reviews'] = {}

  const ratingElement = $item.find('i.a-icon-star-mini span.a-icon-alt')
  const ratingText = ratingElement.text().trim()
  if (ratingText) {
    reviews.averageRating = ratingText
  }

  const reviewCountElement = $item
    .find('a[aria-label]')
    .filter((_, element) => /^[\d.,]+\s+(ratings?|classificaç(ão|ões))$/i.test($(element).attr('aria-label')!.trim()))
    .find('span')
    .first()
  const reviewCount = reviewCountElement.text().trim()
  if (reviewCount) {
    reviews.reviewCount = reviewCount
  }

  // Extract image URL
  const imageUrl = $item.find('img.s-image').attr('src') || undefined

  // Check Prime eligibility
  const isPrimeEligible = $item.find('i.a-icon-prime').length > 0

  // Extract delivery information
  const deliveryInfo = $item.find('div.udm-primary-delivery-message').text().trim() || undefined

  // Extract product URL
  const domain = getAmazonDomain()
  const productUrl = `https://www.${domain}/-/en/gp/product/${asin}`

  return {
    asin,
    title,
    isSponsored,
    brand,
    price,
    pricePerUnit,
    reviews: Object.keys(reviews).length > 0 ? reviews : undefined,
    imageUrl,
    isPrimeEligible,
    deliveryInfo,
    productUrl,
  }
}