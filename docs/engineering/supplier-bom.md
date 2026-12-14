# Live BOM availability

> Native/reference guide retained from the previous implementation. Product navigation and public API are defined by the [standalone rewrite plan](../rewrite/plan.md) and [new Lab API](../../services/lab/API.md); former Workbench/Fabrication paths are not application routes.

Board Factory can query Mouser Electronics for supplier availability and price tiers using the exact MPNs from an accepted design. This read-only integration uses the Mouser Search API V1. Only MPNs are included in queries. The run ID, design revision, quantities, reference designators, and board artifacts stay local. The client does not call the cart or order APIs.

## Local use

Obtain a Search API key from Mouser and configure it in the server or CLI process environment as `BOARD_FACTORY_MOUSER_API_KEY`. Use a key issued for the account and locale making the queries. The key stays in the server environment and is not included in the output.

Run the CLI with the accepted review ZIP and its independently recorded SHA-256.

```sh
.venv-engineering/bin/python scripts/engineering/supplier_bom.py \
  --review /path/to/review.zip --zip-sha256 SHA256_FROM_BOARD_FACTORY \
  --board-quantity 3
```

The CLI displays a transient report. Live results should be viewed on demand under Mouser's caching and storage restrictions. The report remains outside the immutable engineering review package. The separate ChilaBoard and historical supplier-evidence commands still operate from local inputs.

## Reading the results

- Each line groups reference designators by manufacturer part number and multiplies the number placed by the requested board quantity.
- Mounting-hole references and any components marked do not populate are excluded. Remaining references without a searchable MPN are listed separately.
- The client uses exact part search and independently matches the returned manufacturer number. Letter case can vary. Suffixes, dashes, spacing within the identifier, and packaging codes must match.
- Offers preserve supplier SKU, manufacturer, product link, observation time, reported local stock, minimum order quantity, quantity multiple, lead time and quoted price tiers with currency. A numeric field stays blank when Mouser does not provide an unambiguous value. Numeric prices come from the API's raw amount. Formatted prices remain supplier text.
- An unmatched or incomplete response has its own status. The client shares a 12-second lookup window across batches. Results can be incomplete when the provider truncates a response, rejects a request, rate-limits the client or is unavailable. A failed search leaves stock unknown.
- A supplier observation does not establish fit, pin compatibility, allocation, shipping, total landed cost, or engineering approval. Stock and prices may change after the query.

The environment had no authorized production API key during validation. Offline tests exercised the actual request shape against Mouser's published contract, exact MPN filtering, currency and quantity normalization, delayed retries, missing credentials, and partial observations with a controlled HTTP transport.

Sources: [Mouser Search API](https://www.mouser.com/en/api-search/), [Mouser API V1 contract](https://api.mouser.com/api/docs/ui/index?urls.primaryName=api%2Fdocs%2FV1), [Mouser Search API Terms of Service](https://www.mouser.com/en/apiterms/).
