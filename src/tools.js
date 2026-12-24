import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { AmazonError } from './amazon.js';
import { ASIN } from './normalize.js';

const asin = z.string().regex(ASIN);
const price = z.object({
  display: z.string(),
  amount: z.number().nonnegative().nullable(),
  currency: z.literal('GBP').nullable(),
});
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
      message: known ? error.message : 'The Amazon UK browser tool failed.',
    };
    return { content: [{ type: 'text', text: JSON.stringify(data) }], isError: true };
  }
}

export function createServer(amazon) {
  const server = new McpServer({ name: 'amazon-uk', version: '1.0.0' });

  server.registerTool('amazon_search', {
    description: 'Search the first results page on Amazon UK. Return all usable products by default or choose a slice with limit and offset.',
    inputSchema: {
      query: z.string().trim().min(1).max(200),
      limit: z.number().int().positive().optional(),
      offset: z.number().int().nonnegative().default(0),
    },
    outputSchema: {
      query: z.string(),
      marketplace: z.literal('amazon.co.uk'),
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
  }, ({ query, offset, limit }) => resultOf(() => amazon.search(query, { offset, limit })));

  server.registerTool('amazon_product_details', {
    description: 'Look up a public Amazon UK product by ASIN and read the selected offer, availability, and ratings.',
    inputSchema: { asin: z.string().trim().toUpperCase().regex(ASIN) },
    outputSchema: {
      ...product.shape,
      requestedAsin: asin,
      marketplace: z.literal('amazon.co.uk'),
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
  }, ({ asin }) => resultOf(() => amazon.details(asin)));

  return server;
}
