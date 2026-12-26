import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AmazonError } from './amazon.js';
import { ASIN } from './normalize.js';
import { ORDER_ID } from './orders.js';
import { configuredMarketplace, marketplaceCodes, marketplaces, productFromUrl } from './marketplaces.js';

const asin = z.string().regex(ASIN);
const marketplaceCode = z.enum(marketplaceCodes).optional().describe('Amazon country code. Omit to use the configured marketplace.');
const marketplaceDomain = z.enum(Object.values(marketplaces).map(item => item.domain));
const price = z.object({
  display: z.string(),
  amount: z.number().nonnegative().nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/).nullable(),
});
const orderId = z.string().trim().regex(ORDER_ID);
const order = z.object({
  orderId,
  date: z.string().nullable(),
  total: price.nullable(),
  items: z.array(z.object({
    title: z.string(),
    asin: asin.nullable(),
    url: z.url().nullable(),
    quantity: z.number().int().positive().nullable(),
    status: z.string().nullable(),
  })),
});
const orderList = {
  marketplace: marketplaceDomain,
  offset: z.number().int().nonnegative(),
  nextOffset: z.number().int().nonnegative().nullable(),
  orders: z.array(order),
};
const orderOffset = z.number().int().nonnegative().default(0).describe('Pass nextOffset from the previous order page.');

const observation = price.extend({ date: z.string().nullable() });
const product = z.object({
  asin,
  title: z.string(),
  url: z.url(),
  price: price.nullable(),
});
const annotations = { readOnlyHint: true, idempotentHint: true, openWorldHint: true };

async function resultOf(operation) {
  try {
    const data = await operation();
    return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
  } catch (error) {
    const known = error instanceof AmazonError;
    if (!known) console.error(error);
    const data = {
      code: known ? error.code : 'internal_error',
      message: known ? error.message : 'The Amazon browser tool failed.',
    };
    return { content: [{ type: 'text', text: JSON.stringify(data) }], isError: true };
  }
}

const productInput = {
  asin: z.string().trim().toUpperCase().regex(ASIN).optional(),
  url: z.url().optional().describe('Amazon product URL. Its hostname selects the marketplace.'),
  marketplace: marketplaceCode,
};

function resolveProduct({ asin, url, marketplace }, defaultMarketplace) {
  if (Boolean(asin) === Boolean(url)) {
    throw new AmazonError('invalid_product', 'Provide either an ASIN or an Amazon product URL.');
  }
  if (url) {
    const product = productFromUrl(url);
    if (!product || (marketplace && marketplace !== product.marketplace.code)) {
      throw new AmazonError('invalid_product', 'Use a product URL from a supported Amazon marketplace and matching country code.');
    }
    return product;
  }
  return { asin, marketplace: marketplaces[marketplace] ?? defaultMarketplace };
}

export function createServer(amazon, defaultMarketplace = configuredMarketplace()) {
  const server = new McpServer({ name: 'amazon-mcp', version: '1.0.0' });

  server.registerTool('amazon_search', {
    description: 'Search the first results page on Amazon. The configured default is ' + defaultMarketplace.domain + '. Choose limit and offset to return a slice.',
    inputSchema: {
      query: z.string().trim().min(1).max(200),
      marketplace: marketplaceCode,
      limit: z.number().int().positive().optional(),
      offset: z.number().int().nonnegative().default(0),
    },
    outputSchema: {
      query: z.string(),
      marketplace: marketplaceDomain,
      offset: z.number().int().nonnegative(),
      total: z.number().int().nonnegative(),
      nextOffset: z.number().int().nonnegative().nullable(),
      products: z.array(product.omit({ title: true }).extend({
        brand: z.string().nullable(),
        name: z.string(),
        tagline: z.string().nullable(),
        priceOptions: z.array(price),
        voucherPrice: price.nullable(),
        sponsored: z.boolean().nullable(),
        rating: z.number().min(0).max(5).nullable(),
        ratingCount: z.number().int().nonnegative().nullable(),
        delivery: z.string().nullable(),
      })),
    },
    annotations,
  }, ({ query, offset, limit, marketplace }) => resultOf(() => amazon.search(query, {
    offset, limit, marketplace: marketplaces[marketplace] ?? defaultMarketplace,
  })));

  server.registerTool('amazon_view_basket', {
    description: 'View the active Amazon shopping basket in this Chrome session. Returns products, quantities, and the displayed basket subtotal. The final delivered total is shown at checkout.',
    inputSchema: { marketplace: marketplaceCode },
    outputSchema: {
      marketplace: marketplaceDomain,
      url: z.url(),
      subtotal: price.nullable(),
      items: z.array(z.object({
        asin,
        lineId: z.string().nullable(),
        title: z.string(),
        url: z.url(),
        quantity: z.number().int().positive().nullable(),
        selected: z.boolean().nullable(),
        price: price.nullable(),
      })),
    },
    annotations,
  }, ({ marketplace }) => resultOf(() => amazon.basket(marketplaces[marketplace] ?? defaultMarketplace)));

  server.registerTool('amazon_set_basket_quantity', {
    description: 'Set an existing Amazon basket line to an exact quantity. Set quantity to 0 to remove it. Use only when the user requests the change. Use the lineId from View Basket when the same ASIN appears more than once.',
    inputSchema: {
      asin: z.string().trim().toUpperCase().regex(ASIN).optional(),
      lineId: z.string().regex(/^[\w.:-]+$/).max(200).optional(),
      quantity: z.number().int().nonnegative(),
      marketplace: marketplaceCode,
    },
    outputSchema: {
      marketplace: marketplaceDomain,
      basketUrl: z.url(),
      lineId: z.string().nullable(),
      asin: asin.nullable(),
      previousQuantity: z.number().int().nonnegative(),
      quantity: z.number().int().nonnegative(),
      changed: z.boolean(),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  }, (args) => resultOf(() => {
    if (Boolean(args.asin) === Boolean(args.lineId)) {
      throw new AmazonError('invalid_product', 'Provide either an ASIN or a basket lineId.');
    }
    return amazon.setBasketQuantity(args, marketplaces[args.marketplace] ?? defaultMarketplace);
  }));

  server.registerTool('amazon_product_details', {
    description: 'Look up a public Amazon product by ASIN or product URL and read the selected offer, availability, and ratings.',
    inputSchema: productInput,
    outputSchema: {
      ...product.shape,
      requestedAsin: asin,
      marketplace: marketplaceDomain,
      availability: z.string().nullable(),
      soldBy: z.string().nullable(),
      dispatchedBy: z.string().nullable(),
      condition: z.string().nullable(),
      delivery: z.array(z.object({ display: z.string(), charge: z.number().nonnegative().nullable() })),
      voucher: z.string().nullable(),
      voucherPrice: price.nullable(),
      manufacturerContent: z.array(z.object({
        heading: z.string(), text: z.string().nullable(), images: z.array(z.url()),
      })),
      videos: z.array(z.object({
        title: z.string().nullable(), thumbnail: z.url().nullable(), url: z.url().nullable(),
      })),
      rating: z.number().min(0).max(5).nullable(),
      ratingCount: z.number().int().nonnegative().nullable(),
      selectedVariant: z.record(z.string(), z.string()),
      aboutThisItem: z.array(z.string()),
      productDescription: z.string().nullable(),
      productInformation: z.array(z.object({
        heading: z.string(),
        entries: z.array(z.object({ label: z.string(), value: z.string() })),
      })),
      images: z.array(z.url()),
      priceHistory: z.object({
        source: z.literal('camelcamelcamel'),
        url: z.url(),
        updatesStopped: z.boolean(),
        offers: z.array(z.object({
          type: z.enum(['amazon', 'third_party_new', 'third_party_used']),
          lowest: observation.nullable(),
          highest: observation.nullable(),
          latest: observation.nullable(),
          average: observation.nullable(),
        })),
      }).optional(),
    },
    annotations,
  }, (args) => resultOf(() => {
    const product = resolveProduct(args, defaultMarketplace);
    return amazon.details(product.asin, product.marketplace);
  }));

  server.registerTool('amazon_add_to_basket', {
    description: 'Add the specified product quantity to the active Amazon basket after verifying the selected one-time offer. Use only when the user asks to add the item. If the user agreed to a price or seller, pass it as expectedPrice or expectedSoldBy. Check the basket before retrying an unverified result.',
    inputSchema: {
      ...productInput,
      quantity: z.number().int().positive().default(1),
      expectedPrice: price.pick({ amount: true, currency: true }).extend({
        amount: z.number().nonnegative(),
        currency: z.string().regex(/^[A-Z]{3}$/),
      }).optional(),
      expectedSoldBy: z.string().trim().min(1).optional(),
    },
    outputSchema: {
      asin,
      title: z.string(),
      marketplace: marketplaceDomain,
      addedQuantity: z.number().int().positive(),
      basketQuantity: z.number().int().positive(),
      unitPrice: price,
      basketUrl: z.url(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  }, (args) => resultOf(() => {
    const product = resolveProduct(args, defaultMarketplace);
    return amazon.addToBasket(product.asin, product.marketplace, args);
  }));

  server.registerTool('amazon_list_orders', {
    description: 'Read past orders and their visible items from the signed-in Amazon session. Optionally choose a year. Shipment status can include cancelled or returned orders.',
    inputSchema: { marketplace: marketplaceCode, year: z.number().int().min(1000).max(9999).optional(), offset: orderOffset },
    outputSchema: orderList,
    annotations,
  }, ({ marketplace, year, offset }) => resultOf(() => amazon.orders({
    year, offset,
  }, marketplaces[marketplace] ?? defaultMarketplace)));

  server.registerTool('amazon_search_orders', {
    description: 'Search the signed-in Amazon order history for a product or order using Amazon’s own search.',
    inputSchema: { marketplace: marketplaceCode, query: z.string().trim().min(1).max(200), offset: orderOffset },
    outputSchema: orderList,
    annotations,
  }, ({ marketplace, query, offset }) => resultOf(() => amazon.orders({
    query, offset,
  }, marketplaces[marketplace] ?? defaultMarketplace)));

  server.registerTool('amazon_order_details', {
    description: 'Read the items and displayed totals for one exact order by its Amazon order number.',
    inputSchema: { marketplace: marketplaceCode, orderId },
    outputSchema: { ...order.shape, marketplace: marketplaceDomain },
    annotations,
  }, ({ marketplace, orderId }) => resultOf(() => amazon.orderDetails(orderId, marketplaces[marketplace] ?? defaultMarketplace)));

  return server;
}
