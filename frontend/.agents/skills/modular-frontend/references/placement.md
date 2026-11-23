# Code placement

## Does opening a URL require a page of its own?

For `/cart`, the application registers the route. The screen that lists cart lines, edits quantities and shows the total can live entirely in `modules/cart/`. A file-based router may require a route file. That file can read the route parameters and render the screen exported by the cart. If the repository lets modules publish route definitions, the application can register the cart's definition at startup.

The catalog page has an extra decision to make. Selecting a mug in the store adds it to the cart. Selecting the same mug in a gift picker chooses a gift. The catalog's product list can call `onSelect(productId)`, and `pages/catalog/catalog-page.ts` can supply the cart's public `addItem` operation. The cart decides what happens when the shopper adds a second mug. When one capability always requires another, a module can call the other module's public entry directly if the dependency stays one-way.

## Which part of “Add to cart” belongs in a UI kit?

A keyboard fix that also applies to “Close dialog” belongs in `shared/ui/button/`. A control that calls `addItem` and explains a quantity limit belongs in `modules/cart/ui/`. It can use the shared button and stay private while only the cart uses it. If a recommendations page also needs that control, export it through the cart's public entry. Both callers then get the same explanation when the shopper reaches the limit.

## Where does data used by two modules live?

Suppose the wishlist and recommendations both show a product's current display name. Have them read it through the catalog's public entry. When a merchant renames a mug, the catalog supplies the new name to both views. A date formatter that either view can use without knowing what a product is can live in `shared/lib/`.

If the callers are children of the same module, a private detail can stay with their parent. For example, `cart/delivery/` and `cart/pickup/` can both read an item-count helper from `cart/commons/`. Publish the count from the cart's entry if the store header needs it too.

## Which API handles a refused quantity change?

The client in `shared/api/` sends the authenticated request and checks the response against the wire contract. The cart interprets the store's `stock_exceeded` reply as a refusal the quantity field can explain. That mapping can live in `modules/cart/api/`, a private directory. Other callers change quantities through the operations exported by `modules/cart/index.ts`. If the existing client already returns the result the cart needs, the cart can use it directly.

## Further reading

- [Shared code and UI kits](shared-and-ui.md)
- [Public APIs and submodules](module-boundaries.md)
- [Inside a module](module-internals.md)
- [Data and command contracts](state-and-api.md)
