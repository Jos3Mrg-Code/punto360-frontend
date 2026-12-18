/**
 * Precio a mostrar para un producto. En productos con variantes el precio que se
 * cobra es el de cada variante, no el del producto: mostramos el de las variantes
 * activas (o su rango si difieren) para que la lista no muestre un precio viejo.
 */
export interface PriceRange { priceMin?: number; priceMax?: number }

interface WithVariants {
    has_variants?: boolean;
    product_variants?: { sale_price?: unknown; is_active?: boolean | null }[];
}

export function variantPriceRange(p: WithVariants): PriceRange {
    if (!p.has_variants) return {};
    const prices = (p.product_variants ?? [])
        .filter(v => v.is_active !== false)
        .map(v => Number(v.sale_price))
        .filter(n => Number.isFinite(n));
    if (prices.length === 0) return {};
    return { priceMin: Math.min(...prices), priceMax: Math.max(...prices) };
}

export function formatProductPrice(salePrice: number | string, range: PriceRange): string {
    const fmt = (n: number) => `$${n.toLocaleString()}`;
    if (range.priceMin === undefined || range.priceMax === undefined) return fmt(Number(salePrice));
    return range.priceMin === range.priceMax ? fmt(range.priceMin) : `${fmt(range.priceMin)} – ${fmt(range.priceMax)}`;
}
