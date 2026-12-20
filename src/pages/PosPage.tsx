import { toast } from "../lib/toast";
import { scannerNormalize } from "../utils/scannerFix";
import { useEffect, useState, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { printReceipt, formatSaleNumber, getPaperWidth, PAPER_WIDTH_KEY, type ReceiptHeader } from "../lib/receipt";
import { ShoppingCart, Search, CreditCard, Banknote, Building2, Plus, Minus, Trash2, CheckCircle2, Loader2, AlertTriangle, TrendingUp, Receipt, Wallet, UserCheck, X, Pause, Clock, Layers, ScanLine, SplitSquareHorizontal, PiggyBank, Percent } from "lucide-react";
import { api } from "../api/axios";
import { useAuth } from "../auth/AuthContext";
import BarcodeScannerModal from "../components/ui/BarcodeScannerModal";
import CashPadModal from "../components/ui/CashPadModal";
import type { ProductRow } from "./InventoryPage";
import { formatProductPrice, variantPriceRange } from "../lib/variantPrice";

interface VariantMapEntry {
  id: string; sku: string; sale_price: number;
  product_id: string; unit_type: string; stock: number; label: string;
}

interface VariantOption {
  id: string;
  sku: string;
  sale_price: number;
  cost_price: number;
  is_active: boolean;
  stock: { quantity: number }[];
  values: {
    attribute_value: {
      id: string;
      value: string;
      attribute: { id: string; name: string };
    };
  }[];
}

function variantLabel(v: VariantOption) {
  return v.values.map(x => `${x.attribute_value.attribute.name}: ${x.attribute_value.value}`).join(" / ");
}

interface CustomerOption {
  id: string;
  name: string;
  phone?: string;
  balance: number;
  credit_limit?: number;
  /** Saldo a favor (devoluciones que el cliente dejó en la tienda) */
  storeCredit: number;
}

interface ShiftStats {
  cashSales: number;
  cardSales: number;
  transferSales: number;
  totalSales: number;
  ticketsCount: number;
  totalConsignment?: number;
  totalNegocio?: number;
}

const cop = (n: number) =>
  new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", maximumFractionDigits: 0 }).format(n);

interface CartItem {
  product: ProductRow;
  quantity: number;
  customPrice: number;
  variantId?: string;
  variantLabel?: string;
  // Stock de la variante al momento de agregarla — para productos simples se usa
  // product.stockCount, pero el stock de variante no vive ahí, así que sin esto
  // el tope de cantidad quedaba sin aplicar una vez cerrado el selector de variante.
  maxStock?: number;
}

export default function PosPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const isCajero = user?.role === 'CAJERO';
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "CARD" | "TRANSFER" | "CREDIT" | "MIXED" | "STORE_CREDIT">("CASH");
  // Pago con saldo a favor: lo que el saldo no cubra se paga con este método
  const [remainderMethod, setRemainderMethod] = useState<"CASH" | "CARD" | "TRANSFER">("CASH");
  const [splitAmounts, setSplitAmounts] = useState<{ CASH: string; CARD: string; TRANSFER: string }>({ CASH: "", CARD: "", TRANSFER: "" });
  const [customerSearch, setCustomerSearch] = useState("");
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerOption | null>(null);
  const [showCustomerDropdown, setShowCustomerDropdown] = useState(false);
  const customerSearchRef = useRef<HTMLInputElement>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [saleType, setSaleType] = useState<"WHOLESALE" | "RETAIL">("WHOLESALE");
  const [weightPrompt, setWeightPrompt] = useState<ProductRow | null>(null);
  const [weightInput, setWeightInput] = useState("");
  const [consignmentPrompt, setConsignmentPrompt] = useState<ProductRow | null>(null);
  const [consignmentPrice, setConsignmentPrice] = useState("");
  const [hasCashSession, setHasCashSession] = useState<boolean | null>(null);
  const [showScanner, setShowScanner] = useState(false);
  const [showCashPad, setShowCashPad] = useState(false);
  const isTouch = window.matchMedia("(pointer: coarse)").matches;
  const isBillCompany = user?.companyId === 'f87452d7-6d54-4ccd-88f1-b99d597594d8';
  
  const [cashReceived, setCashReceived] = useState<string>("");
  const [isPriceEditing, setIsPriceEditing] = useState<string | null>(null);
  const [showStats, setShowStats] = useState(false);
  const [shiftStats, setShiftStats] = useState<ShiftStats | null>(null);
  const [pendingSales, setPendingSales] = useState<any[]>([]);
  const [showPending, setShowPending] = useState(false);
  const [variantPrompt, setVariantPrompt] = useState<{ product: ProductRow; variants: VariantOption[] } | null>(null);
  const [printData, setPrintData] = useState<{ items: CartItem[]; total: number; change: number; cashReceived?: number; paymentMethod: string; payments?: { method: string; amount: number }[]; customerName?: string; saleNumber: number | null; date: Date; saleType?: string } | null>(null);
  const [paperWidth, setPaperWidth] = useState<number>(getPaperWidth);
  const [receiptInfo, setReceiptInfo] = useState<ReceiptHeader | null>(null);
  const variantMap = useRef<Record<string, VariantMapEntry>>({});

  // Descuento manual de toda la tienda (interruptor + % editable, sin fecha de vigencia)
  const [discountActive, setDiscountActive] = useState(false);
  const [discountPercent, setDiscountPercent] = useState(0);
  const [showDiscountModal, setShowDiscountModal] = useState(false);
  const [discountDraftActive, setDiscountDraftActive] = useState(false);
  const [discountDraftPercent, setDiscountDraftPercent] = useState("0");

  // Copia del descuento en un ref: fetchProducts se llama desde el useEffect de
  // montaje y desde el intervalo, que guardan la version de la funcion del primer
  // render; si withDiscount leyera el estado veria siempre el valor inicial (apagado)
  // y el catalogo saldria sin descuento.
  const discountRef = useRef({ active: false, percent: 0 });
  const applyDiscountState = (active: boolean, percent: number) => {
    discountRef.current = { active, percent };
    setDiscountActive(active);
    setDiscountPercent(percent);
  };

  const withDiscount = (price: number) => {
    const { active, percent } = discountRef.current;
    return active && percent > 0 ? Math.round(price * (1 - percent / 100)) : price;
  };

  const fetchShiftStats = async () => {
    try {
      const res = await api.get("/cash-registers/current/stats");
      if (res.data) setShiftStats(res.data);
    } catch { /* silencioso */ }
  };

  const fetchPendingSales = async () => {
    try {
      const res = await api.get("/sales/pending");
      setPendingSales(res.data);
    } catch { /* silencioso */ }
  };

  const handleHoldSale = async () => {
    if (cart.length === 0) return;
    try {
      await api.post("/sales/pending", {
        items: cart.map(c => ({ productId: c.product.id, variantId: c.variantId, quantity: c.quantity, price: c.customPrice })),
        total: cartTotal,
      });
      setCart([]);
      setCashReceived("");
      setSelectedCustomer(null);
      setCustomerSearch("");
      fetchPendingSales();
    } catch (error: any) {
      alert(error.response?.data?.message || "Error al guardar la factura.");
    }
  };

  const handleResumeSale = (sale: any) => {
    const items = sale.sale_items.map((item: any) => ({
      product: {
        id: item.product_id,
        name: item.products.name,
        sku: item.products.sku,
        sale_price: Number(item.price),
        unit_type: "UNIT",
        stockCount: 999,
        is_active: true,
        cost_price: 0,
      },
      quantity: Number(item.quantity),
      customPrice: Number(item.price),
      variantId: item.variant_id ?? undefined,
      variantLabel: item.variants ? variantLabel(item.variants) : undefined,
    }));
    setCart(items);
    setShowPending(false);
    api.delete(`/sales/${sale.id}/discard`).then(fetchPendingSales);
  };

  const handleDiscardPending = async (id: string) => {
    if (!window.confirm("¿Descartar esta factura pendiente?")) return;
    await api.delete(`/sales/${id}/discard`);
    fetchPendingSales();
  };

  const fetchCustomers = async () => {
    try {
      const res = await api.get("/customers");
      setCustomers(res.data.map((c: any) => ({
        id: c.id,
        name: c.name,
        phone: c.phone,
        balance: Number(c.balance ?? 0),
        credit_limit: c.credit_limit ? Number(c.credit_limit) : undefined,
        storeCredit: Number(c.storeCredit ?? 0),
      })));
    } catch { /* silencioso */ }
  };

  const fetchVariantMap = () => {
    api.get("/products/variant-map").then(res => { variantMap.current = res.data; }).catch(() => {});
  };

  const fetchDiscount = async () => {
    try {
      const res = await api.get("/companies/discount");
      applyDiscountState(!!res.data.active, Number(res.data.percent) || 0);
    } catch { /* silencioso */ }
  };

  useEffect(() => {
    // El descuento debe quedar cargado ANTES de pintar el catálogo, para que
    // los precios con descuento salgan bien desde el primer render.
    fetchDiscount().then(fetchProducts);
    fetchCustomers();
    fetchVariantMap();
    api.get("/companies/receipt-info").then(res => setReceiptInfo(res.data)).catch(() => {});
    api.get("/cash-registers/current")
      .then(res => {
        setHasCashSession(!!res.data);
        if (res.data) {
          fetchShiftStats();
          fetchPendingSales();
        }
      })
      .catch(() => setHasCashSession(false));

    // El catálogo (con stock) se carga una sola vez al abrir el POS; si la pantalla
    // queda abierta un buen rato y otro dispositivo vende el mismo producto, el stock
    // en pantalla queda desactualizado aunque el backend sí lo valide en tiempo real.
    // También recoge si otro dispositivo activó/cambió el descuento de toda la tienda.
    // Refrescamos cada 2 min para que lo que se ve coincida con lo que el backend aceptará.
    const interval = setInterval(() => {
      fetchDiscount().then(fetchProducts);
      fetchVariantMap();
    }, 120000);
    // Al volver a esta pestaña (p. ej. después de cambiar un precio en otra) se
    // recarga enseguida, sin esperar el siguiente ciclo de 2 min.
    const onVisible = () => {
      if (document.visibilityState === "visible") { fetchProducts(); fetchVariantMap(); }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(interval); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  const fetchProducts = async () => {
    try {
      const res = await api.get("/products");
      const mapped = res.data.map((p: any) => {
        // El rango de las variantes también lleva el descuento: es el precio que se cobra al agregarlas.
        const range = variantPriceRange(p);
        return {
        id: p.id,
        sku: p.sku,
        name: p.name,
        cost_price: p.cost_price,
        sale_price: withDiscount(Number(p.sale_price)),
        unit_type: p.unit_type || "UNIT",
        stockCount: p.stock && p.stock.length > 0 ? Number(p.stock[0].quantity) : 0,
        is_active: p.is_active,
        is_consignment: p.is_consignment ?? false,
        has_variants: p.has_variants ?? false,
        priceMin: range.priceMin === undefined ? undefined : withDiscount(range.priceMin),
        priceMax: range.priceMax === undefined ? undefined : withDiscount(range.priceMax),
      };
      });
      setProducts(mapped);
    } catch (error) {
      console.error("Error fetching POS products", error);
    }
  };

  // Auto-add by exact SKU scan (product or variant)
  useEffect(() => {
    const q = searchQuery.trim();
    if (!q || q.length < 6) return;

    // Check if exact product SKU match (non-variant)
    const exactProduct = products.find(p => p.sku.toLowerCase() === q.toLowerCase() && p.is_active && !p.has_variants);
    if (exactProduct) {
      addToCart(exactProduct);
      setSearchQuery("");
      return;
    }

    // Only call variant API if no product matches at all (not partial match either)
    const hasProductMatch = products.some(p => p.is_active && (
      p.name.toLowerCase().includes(q.toLowerCase()) || p.sku.toLowerCase().includes(q.toLowerCase())
    ));
    if (hasProductMatch) return;

    const addScannedVariant = (parentProduct: ProductRow, v: { id: string; stock: number; price: number; label: string }) => {
      if (v.stock === 0) { toast.error("Variante sin stock disponible"); return; }
      setCart(prev => {
        const existing = prev.find(i => i.variantId === v.id);
        if (existing) {
          if (existing.quantity >= v.stock) return prev;
          return prev.map(i => i.variantId === v.id ? { ...i, quantity: i.quantity + 1, maxStock: v.stock } : i);
        }
        return [...prev, { product: parentProduct, quantity: 1, customPrice: withDiscount(v.price), variantId: v.id, variantLabel: v.label, maxStock: v.stock }];
      });
    };

    /** Consulta la variante al servidor: trae el precio y el stock vigentes. */
    const fetchScanned = async () => {
      const res = await api.get(`/products/scan/${encodeURIComponent(q)}`);
      // Si type es 'product', data es el producto (solo se usa su id)
      return res.data as { type: 'product' | 'variant'; data: VariantOption & { products: { id: string; name: string; unit_type: string } } };
    };
    const toEntry = (variant: VariantOption) => ({
      id: variant.id,
      stock: Number(variant.stock[0]?.quantity ?? 0),
      price: Number(variant.sale_price),
      label: variantLabel(variant),
    });

    // El mapa precargado solo dice que el código es una variante conocida. El precio
    // se pide al servidor en el momento, porque pudo cambiar desde otro equipo después
    // de cargar el mapa; si no hay red, se usa el del mapa para no frenar la venta.
    const mapped = variantMap.current[q] ?? variantMap.current[q.toUpperCase()];
    if (mapped) {
      const parentProduct = products.find(p => p.id === mapped.product_id);
      if (parentProduct) {
        setSearchQuery("");
        fetchScanned()
          .then(({ type, data }) => {
            if (type === 'variant' && data.id === mapped.id) addScannedVariant(parentProduct, toEntry(data));
            else addScannedVariant(parentProduct, { id: mapped.id, stock: mapped.stock, price: mapped.sale_price, label: mapped.label });
          })
          .catch(() => addScannedVariant(parentProduct, { id: mapped.id, stock: mapped.stock, price: mapped.sale_price, label: mapped.label }));
        return;
      }
    }

    // Código que no está en el mapa: se busca directamente en el servidor
    const timeout = setTimeout(async () => {
      try {
        const { type, data } = await fetchScanned();
        if (type === 'product') {
          const p = products.find(prod => prod.id === data.id);
          if (p) { addToCart(p); setSearchQuery(""); }
        } else {
          const variant = data as VariantOption & { products: { id: string; name: string; unit_type: string } };
          const parentProduct = products.find(p => p.id === variant.products.id);
          if (!parentProduct) return;
          addScannedVariant(parentProduct, toEntry(variant));
          setSearchQuery("");
        }
      } catch { /* not found */ }
    }, 150);
    return () => clearTimeout(timeout);
  }, [searchQuery, products]);

  const visibleProducts = useMemo(() => {
    return products
      .filter((p) => p.is_active)
      .filter((p) => {
        if (!searchQuery) return true;
        const q = searchQuery.toLowerCase();
        return p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q);
      });
  }, [products, searchQuery]);

  const commitConsignmentSale = () => {
    if (!consignmentPrompt) return;
    const parsedPrice = parseFloat(consignmentPrice);
    if (isNaN(parsedPrice) || parsedPrice <= 0) {
      toast.error("Ingresa un valor válido mayor a cero.");
      return;
    }
    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === consignmentPrompt.id);
      if (existing) {
        return prev.map((item) =>
          item.product.id === consignmentPrompt.id ? { ...item, customPrice: parsedPrice } : item
        );
      }
      return [...prev, { product: consignmentPrompt, quantity: 1, customPrice: parsedPrice }];
    });
    setConsignmentPrompt(null);
    setConsignmentPrice("");
  };

  const addToCart = async (product: ProductRow) => {
    if (product.has_variants) {
      try {
        const res = await api.get(`/products/${product.id}/variants`);
        setVariantPrompt({ product, variants: res.data });
      } catch {
        toast.error("No se pudieron cargar las variantes");
      }
      return;
    }

    if (!product.is_consignment && product.stockCount === 0) return;

    if (product.is_consignment) {
      setConsignmentPrompt(product);
      setConsignmentPrice("");
      return;
    }

    if (product.unit_type === "WEIGHT") {
      setWeightPrompt(product);
      setWeightInput("");
      return;
    }

    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === product.id && !item.variantId);
      if (existing) {
        if (existing.quantity >= product.stockCount) return prev;
        return prev.map((item) =>
          item.product.id === product.id && !item.variantId ? { ...item, quantity: item.quantity + 1 } : item
        );
      }
      return [...prev, { product, quantity: 1, customPrice: product.sale_price }];
    });
  };

  const addVariantToCart = (product: ProductRow, variant: VariantOption) => {
    const stock = Number(variant.stock[0]?.quantity ?? 0);
    if (stock === 0) { toast.error("Esta variante no tiene stock disponible"); return; }
    const label = variantLabel(variant);
    setCart((prev) => {
      const existing = prev.find((item) => item.variantId === variant.id);
      if (existing) {
        if (existing.quantity >= stock) return prev;
        return prev.map((item) => item.variantId === variant.id ? { ...item, quantity: item.quantity + 1 } : item);
      }
      return [...prev, { product, quantity: 1, customPrice: withDiscount(Number(variant.sale_price)), variantId: variant.id, variantLabel: label, maxStock: stock }];
    });
    setVariantPrompt(null);
    setSearchQuery("");
  };

  const commitWeightSale = () => {
    if (!weightPrompt) return;
    const parsedWeight = parseFloat(weightInput);
    if (isNaN(parsedWeight) || parsedWeight <= 0) {
      toast.error("Ingresa un peso válido mayor a cero.");
      return;
    }
    if (parsedWeight > weightPrompt.stockCount) {
      alert(`No hay suficiente inventario (Max: ${weightPrompt.stockCount}).`);
      return;
    }
    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === weightPrompt.id);
      if (existing) {
        return prev.map((item) =>
          item.product.id === weightPrompt.id ? { ...item, quantity: parsedWeight } : item
        );
      }
      return [...prev, { product: weightPrompt, quantity: parsedWeight, customPrice: weightPrompt.sale_price }];
    });
    setWeightPrompt(null);
  };

  const cartKey = (item: CartItem) => item.variantId ?? item.product.id;

  const updateQuantity = (key: string, delta: number) => {
    setCart((prev) => prev.map(item => {
      if (cartKey(item) !== key) return item;
      const newQty = item.quantity + delta;
      if (newQty <= 0) return item;
      const maxStock = item.variantId ? (item.maxStock ?? 9999) : item.product.stockCount;
      if (newQty > maxStock) return item;
      return { ...item, quantity: newQty };
    }));
  };

  // Escribir la cantidad directamente desde el teclado (en vez de solo +/-).
  // Se deja escribir cualquier número mientras el cajero teclea; el tope de
  // stock se aplica al salir del campo (onBlur), no en cada tecla, para no
  // pelearle el valor mientras todavía está escribiendo (ej. de "1" a "12").
  const setQuantityTyped = (key: string, raw: string) => {
    setCart((prev) => prev.map(item => {
      if (cartKey(item) !== key) return item;
      const parsed = parseInt(raw, 10);
      if (isNaN(parsed)) return item;
      return { ...item, quantity: parsed };
    }));
  };

  const clampQuantity = (key: string) => {
    setCart((prev) => prev.map(item => {
      if (cartKey(item) !== key) return item;
      const maxStock = item.variantId ? (item.maxStock ?? 9999) : item.product.stockCount;
      const clamped = Math.min(Math.max(item.quantity || 1, 1), maxStock);
      return { ...item, quantity: clamped };
    }));
  };

  const removeFromCart = (key: string) => {
    setCart((prev) => prev.filter((item) => cartKey(item) !== key));
  };

  const cartTotal = useMemo(() => {
    return cart.reduce((acc, item) => acc + (item.customPrice * item.quantity), 0);
  }, [cart]);

  const change = useMemo(() => {
    const received = parseFloat(cashReceived);
    if (isNaN(received) || received < cartTotal) return 0;
    return received - cartTotal;
  }, [cashReceived, cartTotal]);

  // Pago mixto: desglose por método, debe sumar exacto al total del carrito
  const splitEntries = useMemo(() => {
    return (["CASH", "CARD", "TRANSFER"] as const)
      .map(method => ({ method, amount: parseFloat(splitAmounts[method]) || 0 }))
      .filter(p => p.amount > 0);
  }, [splitAmounts]);
  const splitSum = useMemo(() => splitEntries.reduce((s, p) => s + p.amount, 0), [splitEntries]);
  const splitValid = paymentMethod === 'MIXED' && splitEntries.length >= 2 && Math.abs(splitSum - cartTotal) < 1;

  // Saldo a favor: se usa hasta cubrir el total; el resto se cobra con otro método
  const creditApplied = paymentMethod === 'STORE_CREDIT' && selectedCustomer
    ? Math.min(Math.max(selectedCustomer.storeCredit, 0), cartTotal) : 0;
  const creditRemainder = Math.max(cartTotal - creditApplied, 0);
  const storeCreditValid = paymentMethod === 'STORE_CREDIT' && !!selectedCustomer && creditApplied > 0;
  const storeCreditPayments = creditRemainder > 0
    ? [{ method: 'STORE_CREDIT', amount: creditApplied }, { method: remainderMethod, amount: creditRemainder }]
    : undefined;

  const handleCheckout = async () => {
    if (cart.length === 0) return;
    if (paymentMethod === 'CREDIT' && !selectedCustomer) {
      toast.warning("Selecciona un cliente para registrar una venta a crédito.");
      return;
    }
    if (paymentMethod === 'MIXED' && !splitValid) {
      toast.warning("La suma de los métodos de pago debe ser igual al total.");
      return;
    }
    if (paymentMethod === 'STORE_CREDIT' && !storeCreditValid) {
      toast.warning("Selecciona un cliente con saldo a favor.");
      return;
    }
    // Con saldo parcial la venta se registra como pago mixto: saldo + resto
    const sentMethod = paymentMethod === 'STORE_CREDIT' && storeCreditPayments ? 'MIXED' : paymentMethod;
    const sentPayments = paymentMethod === 'MIXED' ? splitEntries
      : paymentMethod === 'STORE_CREDIT' ? storeCreditPayments : undefined;
    setIsProcessing(true);
    try {
      const payload: any = {
        items: cart.map(c => ({
          productId: c.product.id,
          variantId: c.variantId,
          quantity: c.quantity,
          price: c.customPrice,
        })),
        total: cartTotal,
        paymentMethod: sentMethod,
      };
      if (sentPayments) {
        payload.payments = sentPayments;
      }
      if ((paymentMethod === 'CREDIT' || paymentMethod === 'STORE_CREDIT') && selectedCustomer) {
        payload.customerId = selectedCustomer.id;
      }
      if (user?.saleTypeEnabled) {
        payload.saleType = saleType;
      }
      const res = await api.post("/sales", payload);
      const received = parseFloat(cashReceived);
      setPrintData({
        items: [...cart],
        total: cartTotal,
        change,
        cashReceived: isNaN(received) ? undefined : received,
        paymentMethod: sentMethod,
        payments: sentPayments,
        customerName: selectedCustomer?.name,
        // Consecutivo y fecha vienen del backend: la factura debe reflejar
        // el momento de la venta, no el de la impresión
        saleNumber: res.data?.sale_number ?? null,
        date: res.data?.created_at ? new Date(res.data.created_at) : new Date(),
        saleType: user?.saleTypeEnabled ? saleType : undefined,
      });
      setCart([]);
      setCashReceived("");
      setSplitAmounts({ CASH: "", CARD: "", TRANSFER: "" });
      setSelectedCustomer(null);
      setCustomerSearch("");
      setRemainderMethod("CASH");
      fetchProducts();
      fetchShiftStats();
      if (paymentMethod === 'STORE_CREDIT') fetchCustomers();
    } catch (error: any) {
      const msg = error.response?.data?.message || "Error al procesar la venta.";
      // El stock mostrado puede estar desactualizado (otra venta lo cambió mientras
      // tanto); refrescamos y sacamos del carrito el ítem que ya no tiene el stock
      // que la pantalla prometía, para no repetir el mismo error al reintentar.
      if (typeof msg === "string" && msg.includes("Inventario insuficiente")) {
        fetchProducts();
        fetchVariantMap();
        const productIdMatch = msg.match(/Producto ID: ([a-f0-9-]+)/i);
        if (productIdMatch) {
          setCart(prev => prev.filter(item => !(item.product.id === productIdMatch[1] && !item.variantId)));
        }
        toast.error(`${msg}. El inventario estaba desactualizado y ya se refrescó: vuelve a agregar el producto.`);
      } else {
        toast.error(msg);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  // ── Loading state ──────────────────────────────────────────────────────────
  if (hasCashSession === null) {
    return (
        <div className="flex justify-center items-center h-64 gap-3 text-app-text/40">
          <Loader2 size={24} className="animate-spin text-app-accent" />
          <span>Verificando sesión de caja...</span>
        </div>
    );
  }

  // ── Caja Cerrada → Bloqueo ─────────────────────────────────────────────────
  if (hasCashSession === false) {
    return (
        <div className="flex flex-col items-center justify-center h-[calc(100vh-120px)] text-center gap-6">
          <div className="w-24 h-24 rounded-full bg-rose-500/10 border border-rose-500/20 flex items-center justify-center">
            <AlertTriangle size={44} className="text-rose-400" />
          </div>
          <div>
            <h2 className="text-2xl font-bold text-app-text mb-2">Caja Cerrada</h2>
            <p className="text-app-text-muted max-w-sm text-sm leading-relaxed">
              Para registrar ventas primero debes abrir una sesión de caja.<br />
              Ingresa el fondo inicial y comienza el turno.
            </p>
          </div>
          <button
            onClick={() => navigate("/caja")}
            className="px-8 py-3 bg-app-accent text-white font-bold rounded-xl hover:opacity-90 transition-opacity shadow-lg shadow-app-accent/20"
          >
            Abrir Caja →
          </button>
        </div>
    );
  }

  // ── POS Activo ─────────────────────────────────────────────────────────────

  return (
    <>
      <div className="flex flex-col h-[calc(100vh-136px)] -mb-10">
      {/* ── BARRA SUPERIOR (search + dropdown resultados) ── */}
      <div className="flex items-center gap-2 mb-3 relative z-[60]">
        <div className="relative flex-1">
          <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-app-text-muted" size={18} />
          <input
            type="text"
            placeholder="Escanear o buscar producto..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(scannerNormalize(e.target.value))}
            className="w-full bg-app-card border border-app-border rounded-2xl pl-12 pr-4 py-3 text-app-text placeholder-app-text-muted focus:outline-none focus:border-app-accent/50 font-medium text-sm shadow-sm"
            autoFocus
          />
          {searchQuery !== '' && (
            <div className="absolute top-full left-0 right-0 mt-2 bg-app-overlay border border-app-border rounded-2xl shadow-2xl max-h-80 overflow-y-auto z-[70] custom-scrollbar">
              {visibleProducts.length === 0 ? (
                <div className="px-4 py-6 text-center text-app-text-muted text-sm font-bold">Sin resultados</div>
              ) : visibleProducts.map(p => {
                const agotado = !p.is_consignment && !p.has_variants && p.stockCount === 0;
                return (
                  <button
                    key={p.id}
                    onClick={() => { addToCart(p); setSearchQuery(''); }}
                    disabled={agotado}
                    className={`w-full border-b border-app-border last:border-0 ${agotado ? 'opacity-50 cursor-not-allowed' : 'hover:bg-app-accent/5 active:scale-[0.99]'} px-4 py-3 flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-4 text-left transition-all`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <div className="w-8 h-8 rounded-full bg-app-bg border border-app-border flex items-center justify-center font-black text-app-accent text-sm shrink-0">
                        {p.name.charAt(0).toUpperCase()}
                      </div>
                      <div className="flex flex-col min-w-0 flex-1">
                        <span className="text-app-text font-bold text-sm leading-tight">{p.name}</span>
                        <span className="text-app-accent font-mono text-[10px] font-black">{p.sku}</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 justify-between sm:justify-end sm:shrink-0 min-w-0 pl-11 sm:pl-0">
                      {p.has_variants && <span className="px-2 py-0.5 bg-violet-500/20 text-violet-400 text-[9px] font-black rounded uppercase">Vars</span>}
                      {p.is_consignment && <span className="px-2 py-0.5 bg-amber-500/20 text-amber-400 text-[9px] font-black rounded uppercase">Consig.</span>}
                      {agotado && <span className="px-2 py-0.5 bg-rose-500/20 text-rose-500 text-[9px] font-black rounded uppercase">Agotado</span>}
                      {!p.is_consignment && !agotado && <span className="text-app-text-muted text-[10px] font-black uppercase">{p.unit_type === 'WEIGHT' ? `${p.stockCount}Kg` : `${p.stockCount}u`}</span>}
                      <span className={`text-emerald-500 font-black sm:min-w-24 text-right whitespace-nowrap ${p.priceMin !== p.priceMax ? 'text-sm' : 'text-base'}`}>{formatProductPrice(p.sale_price, p)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
        <button onClick={() => setShowScanner(true)}
          className="p-3 bg-app-card border border-app-border rounded-2xl text-app-text-muted hover:text-app-accent hover:border-app-accent/40 transition-colors shrink-0 shadow-sm">
          <ScanLine size={20} />
        </button>
        {(discountActive || !isCajero) && (
          <button
            onClick={() => {
              if (isCajero) return;
              setDiscountDraftActive(discountActive);
              setDiscountDraftPercent(String(discountPercent));
              setShowDiscountModal(true);
            }}
            className={`flex items-center gap-2 px-4 py-3 rounded-2xl border shrink-0 shadow-sm transition-colors ${discountActive ? 'bg-amber-500/10 border-amber-500/40 text-amber-400' : 'bg-app-card border-app-border text-app-text-muted'} ${isCajero ? 'cursor-default' : 'hover:border-amber-500/40'}`}
            title={isCajero ? undefined : "Descuento de toda la tienda"}
          >
            <Percent size={16} />
            <div className="flex flex-col items-start leading-none">
              <span className="text-[9px] font-black uppercase tracking-widest">Descuento</span>
              <span className="text-sm font-black">{discountActive ? `${discountPercent}% OFF` : 'Apagado'}</span>
            </div>
          </button>
        )}
        {!isCajero && (
          <button onClick={() => setShowStats(true)}
            className="flex items-center gap-2 px-4 py-3 bg-app-card border border-app-border rounded-2xl hover:border-app-accent/40 transition-colors shrink-0 shadow-sm">
            <TrendingUp size={16} className="text-app-accent" />
            <div className="flex flex-col items-start leading-none">
              <span className="text-[9px] font-black text-app-text-muted uppercase tracking-widest">Turno</span>
              <span className="text-sm font-black text-app-text">{shiftStats ? cop(shiftStats.totalSales) : '$0'}</span>
            </div>
          </button>
        )}
      </div>

      {/* ── TICKET FULL WIDTH ── */}
      <div className="flex-1 flex flex-col min-h-0 bg-app-sidebar border border-app-border rounded-2xl overflow-hidden">

        {/* Header */}
        <div className="bg-app-accent/10 px-5 py-3 border-b border-app-border flex justify-between items-center shrink-0">
          <div className="flex items-center gap-3">
            <ShoppingCart size={18} className="text-app-accent" />
            <h3 className="text-sm font-black text-app-text uppercase tracking-widest">Ticket</h3>
            {cart.length > 0 && <span className="px-2 py-0.5 bg-app-accent text-white text-[10px] font-black rounded-full">{cart.length}</span>}
          </div>
          <div className="flex items-center gap-1">
            <button onClick={() => { fetchPendingSales(); setShowPending(true); }}
              className="relative p-2 text-app-text-muted hover:text-amber-400 transition-colors rounded-lg hover:bg-app-bg" title="Facturas pendientes">
              <Clock size={17} />
              {pendingSales.length > 0 && <span className="absolute -top-1 -right-1 w-4 h-4 bg-amber-400 text-black text-[9px] font-black rounded-full flex items-center justify-center">{pendingSales.length}</span>}
            </button>
            {cart.length > 0 && (
              <button onClick={handleHoldSale} className="p-2 text-app-text-muted hover:text-amber-400 transition-colors rounded-lg hover:bg-app-bg" title="Pausar factura">
                <Pause size={17} />
              </button>
            )}
          </div>
        </div>

        {/* Items — grid full width */}
        <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar p-4">
          {cart.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-app-text-muted opacity-20 gap-4">
              <ShoppingCart size={64} />
              <p className="font-black uppercase tracking-widest text-sm">Busca o escanea un producto para agregarlo</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
              {cart.map((item) => {
                const key = cartKey(item);
                return (
                  <div key={key} className="flex flex-col bg-app-card rounded-xl p-3 border border-app-border group/cart">
                    <div className="flex justify-between items-start mb-2">
                      <div className="flex flex-col flex-1 min-w-0">
                        <span className="text-app-text font-bold text-sm pr-1 leading-tight line-clamp-2">{item.product.name}</span>
                        {item.variantLabel
                          ? <span className="text-app-accent text-[9px] font-black tracking-wide truncate">{item.variantLabel}</span>
                          : <span className="text-app-text-muted text-[9px] uppercase font-black tracking-widest truncate">{item.product.sku}</span>}
                      </div>
                      <button onClick={() => removeFromCart(key)} className="text-app-text-muted hover:text-rose-500 transition-colors shrink-0 ml-1">
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div className="flex items-center justify-between mt-auto gap-1">
                      <div className="flex-1 min-w-0">
                        {isPriceEditing === key ? (
                          <div className="flex items-center gap-1">
                            <span className="text-app-accent font-bold text-xs">$</span>
                            <input type="number" autoFocus
                              className="w-full bg-app-bg border border-app-accent rounded px-1 py-0.5 text-sm font-bold text-app-accent focus:outline-none"
                              value={item.customPrice}
                              onChange={(e) => { const newP = parseFloat(e.target.value) || 0; setCart(prev => prev.map(i => cartKey(i) === key ? { ...i, customPrice: newP } : i)); }}
                              onBlur={() => setIsPriceEditing(null)}
                              onKeyDown={(e) => e.key === 'Enter' && setIsPriceEditing(null)}
                            />
                          </div>
                        ) : (
                          <button onClick={() => setIsPriceEditing(key)}
                            className="text-app-accent font-black text-sm hover:bg-app-accent/5 px-1 py-0.5 rounded transition-colors truncate w-full text-left" title="Click para editar">
                            ${Number(item.customPrice).toLocaleString()}
                          </button>
                        )}
                      </div>
                      {item.product.unit_type === "WEIGHT" ? (
                        <span className="text-[10px] font-black text-amber-500 px-1.5 py-0.5 bg-amber-500/10 rounded border border-amber-500/20 uppercase shrink-0">{item.quantity}Kg</span>
                      ) : (
                        <div className="flex items-center bg-app-accent/10 rounded-lg p-0.5 border border-app-accent/10 shrink-0">
                          <button onClick={() => updateQuantity(key, -1)} className="p-0.5 hover:bg-app-accent/20 rounded text-app-accent transition-colors"><Minus size={12} /></button>
                          <input
                            type="number"
                            min="1"
                            value={item.quantity}
                            onChange={(e) => setQuantityTyped(key, e.target.value)}
                            onBlur={() => clampQuantity(key)}
                            onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
                            onFocus={(e) => e.target.select()}
                            className="w-9 text-center text-xs font-black text-app-text bg-transparent focus:outline-none focus:bg-app-bg rounded"
                          />
                          <button onClick={() => updateQuantity(key, 1)} className="p-0.5 hover:bg-app-accent/20 rounded text-app-accent transition-colors"><Plus size={12} /></button>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Checkout — fila horizontal */}
        <div className="bg-app-accent/5 border-t border-app-border px-5 py-4 shrink-0">
          <div className="flex flex-wrap items-end gap-3">

            {/* Método de pago */}
            <div className="flex bg-app-bg p-1 rounded-xl border border-app-border shadow-inner gap-1 shrink-0">
              {([
                { key: "CASH",     label: "Efectivo", icon: <Banknote size={14} /> },
                { key: "CARD",     label: "Tarjeta",  icon: <CreditCard size={14} /> },
                { key: "TRANSFER", label: "Transf.",  icon: <Building2 size={14} /> },
                { key: "CREDIT",   label: "Crédito",  icon: <UserCheck size={14} /> },
                { key: "MIXED",    label: "Mixto",    icon: <SplitSquareHorizontal size={14} /> },
                { key: "STORE_CREDIT", label: "Saldo", icon: <PiggyBank size={14} /> },
              ] as const).map(m => (
                <button key={m.key}
                  onClick={() => { setPaymentMethod(m.key); setSelectedCustomer(null); setCustomerSearch(""); setSplitAmounts({ CASH: "", CARD: "", TRANSFER: "" }); setRemainderMethod("CASH"); if (m.key === 'STORE_CREDIT') fetchCustomers(); }}
                  className={`flex flex-col items-center px-3 py-2 rounded-lg transition-all ${paymentMethod === m.key ? 'bg-app-accent text-white shadow-lg shadow-app-accent/20 scale-105' : 'text-app-text-muted hover:bg-app-accent/10'}`}>
                  {m.icon}
                  <span className="text-[9px] font-black uppercase tracking-tighter mt-1">{m.label}</span>
                </button>
              ))}
            </div>

            {/* Tipo de venta */}
            {user?.saleTypeEnabled && (
              <div className="flex gap-1 bg-app-bg p-1 rounded-xl border border-app-border shrink-0">
                <button onClick={() => setSaleType("WHOLESALE")} className={`px-3 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${saleType === "WHOLESALE" ? "bg-violet-600 text-white shadow" : "text-app-text-muted hover:text-app-text"}`}>Mayor.</button>
                <button onClick={() => setSaleType("RETAIL")} className={`px-3 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${saleType === "RETAIL" ? "bg-app-accent text-white shadow" : "text-app-text-muted hover:text-app-text"}`}>Detal</button>
              </div>
            )}

            {/* Cliente (crédito o saldo a favor) */}
            {(paymentMethod === 'CREDIT' || paymentMethod === 'STORE_CREDIT') && (
              <div className="relative flex-1 min-w-48 animate-in slide-in-from-left-2 duration-200">
                {selectedCustomer ? (
                  <div className="flex items-center justify-between bg-app-accent/10 border border-app-accent/30 rounded-xl px-3 py-2">
                    <div className="flex flex-col">
                      <span className="text-app-accent font-black text-sm">{selectedCustomer.name}</span>
                      {paymentMethod === 'STORE_CREDIT' ? (
                      <span className="text-[10px] text-app-text-muted font-bold">
                        Saldo a favor: <span className={selectedCustomer.storeCredit > 0 ? 'text-emerald-400' : 'text-rose-400'}>${selectedCustomer.storeCredit.toLocaleString()}</span>
                        {creditApplied > 0 && selectedCustomer.storeCredit > creditApplied && <span className="ml-2 opacity-60">· le quedan ${(selectedCustomer.storeCredit - creditApplied).toLocaleString()}</span>}
                      </span>
                      ) : (
                      <span className="text-[10px] text-app-text-muted font-bold">
                        Saldo: <span className={selectedCustomer.balance > 0 ? 'text-rose-400' : 'text-emerald-400'}>${selectedCustomer.balance.toLocaleString()}</span>
                        {selectedCustomer.credit_limit !== undefined && <span className="ml-2 opacity-60">/ Límite: ${selectedCustomer.credit_limit.toLocaleString()}</span>}
                      </span>
                      )}
                    </div>
                    <button onClick={() => { setSelectedCustomer(null); setCustomerSearch(""); }} className="text-app-text-muted hover:text-rose-400 transition-colors ml-2"><X size={16} /></button>
                  </div>
                ) : (
                  <div>
                    <div className="relative">
                      <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-app-text-muted" />
                      <input ref={customerSearchRef} type="text" placeholder="Buscar cliente..."
                        value={customerSearch}
                        onChange={(e) => { setCustomerSearch(e.target.value); setShowCustomerDropdown(true); }}
                        onFocus={() => setShowCustomerDropdown(true)}
                        onBlur={() => setTimeout(() => setShowCustomerDropdown(false), 150)}
                        className="w-full bg-app-bg border border-app-border rounded-xl pl-9 pr-4 py-2 text-app-text placeholder-app-text-muted focus:outline-none focus:border-app-accent/50 text-sm"
                      />
                    </div>
                    {showCustomerDropdown && (
                      <div className="absolute bottom-full left-0 right-0 mb-1 bg-app-card border border-app-border rounded-xl shadow-2xl overflow-hidden z-20 max-h-48 overflow-y-auto">
                        {customers.filter(c => (paymentMethod !== 'STORE_CREDIT' || c.storeCredit > 0) && (!customerSearch || c.name.toLowerCase().includes(customerSearch.toLowerCase()) || (c.phone && c.phone.includes(customerSearch)))).slice(0, 6).map(c => (
                          <button key={c.id} onMouseDown={() => { setSelectedCustomer(c); setCustomerSearch(""); setShowCustomerDropdown(false); }}
                            className="w-full flex items-center justify-between px-3 py-2.5 hover:bg-app-accent/10 transition-colors border-b border-app-border last:border-0 text-left">
                            <div className="flex flex-col">
                              <span className="text-app-text font-bold text-sm">{c.name}</span>
                              {c.phone && <span className="text-app-text-muted text-[10px]">{c.phone}</span>}
                            </div>
                            {paymentMethod === 'STORE_CREDIT'
                              ? <span className="text-emerald-400 font-black text-xs">${c.storeCredit.toLocaleString()}</span>
                              : c.balance > 0 && <span className="text-rose-400 font-black text-xs">${c.balance.toLocaleString()}</span>}
                          </button>
                        ))}
                        {customers.filter(c => (paymentMethod !== 'STORE_CREDIT' || c.storeCredit > 0) && (!customerSearch || c.name.toLowerCase().includes(customerSearch.toLowerCase()))).length === 0 && (
                          <div className="px-3 py-3 text-app-text-muted text-xs text-center">{paymentMethod === 'STORE_CREDIT' ? 'Ningún cliente con saldo a favor' : 'Sin resultados'}</div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Saldo a favor: lo que se descuenta y con qué se paga el resto */}
            {paymentMethod === 'STORE_CREDIT' && selectedCustomer && cartTotal > 0 && (
              <div className="flex items-end gap-2 shrink-0 animate-in slide-in-from-left-2 duration-200">
                <div className="bg-emerald-500/10 px-3 py-1.5 rounded-xl border border-emerald-500/20">
                  <div className="text-[9px] font-black text-emerald-500 uppercase tracking-widest">Usa de saldo</div>
                  <div className="text-sm font-black text-emerald-500">${creditApplied.toLocaleString()}</div>
                </div>
                {creditRemainder > 0 && (
                  <div>
                    <div className="text-[9px] font-black text-app-text-muted uppercase tracking-widest mb-1">Resto ${creditRemainder.toLocaleString()} en</div>
                    <div className="flex gap-1 bg-app-bg p-1 rounded-lg border border-app-border">
                      {([
                        { key: "CASH" as const, label: "Efvo.", icon: <Banknote size={12} /> },
                        { key: "CARD" as const, label: "Tarj.", icon: <CreditCard size={12} /> },
                        { key: "TRANSFER" as const, label: "Transf.", icon: <Building2 size={12} /> },
                      ]).map(m => (
                        <button key={m.key} onClick={() => setRemainderMethod(m.key)}
                          className={`flex items-center gap-1 px-2 py-1 rounded-md text-[10px] font-black uppercase transition-all ${remainderMethod === m.key ? 'bg-app-accent text-white' : 'text-app-text-muted hover:text-app-text'}`}>
                          {m.icon}{m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Efectivo recibido */}
            {paymentMethod === 'CASH' && cartTotal > 0 && (
              <div className="flex items-end gap-3 shrink-0">
                {(isTouch || isBillCompany) ? (
                  <button onClick={() => setShowCashPad(true)}
                    className="px-4 py-2 rounded-xl border-2 border-app-accent/40 bg-app-accent/10 text-app-accent font-black text-sm active:scale-95 transition-all flex items-center gap-2">
                    💵 {cashReceived ? `$${parseFloat(cashReceived).toLocaleString()} · Cambio: $${change.toLocaleString()}` : "Ingresar efectivo"}
                  </button>
                ) : (
                  <>
                    <div>
                      <div className="text-[9px] font-black text-app-text-muted uppercase tracking-widest mb-1">Recibido</div>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-app-accent font-bold text-xs">$</span>
                        <input type="number" value={cashReceived} onChange={(e) => setCashReceived(e.target.value)} placeholder="0"
                          className="w-28 bg-app-bg border border-app-accent/30 rounded-lg pl-6 pr-2 py-1.5 text-right text-app-accent font-black text-base focus:outline-none focus:ring-2 focus:ring-app-accent/20" />
                      </div>
                    </div>
                    <div className="bg-emerald-500/10 px-3 py-1.5 rounded-xl border border-emerald-500/20 mb-0.5">
                      <div className="text-[9px] font-black text-emerald-500 uppercase tracking-widest">Cambio</div>
                      <div className="text-lg font-black text-emerald-500">${change.toLocaleString()}</div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Pago mixto — desglose por método, debe sumar el total */}
            {paymentMethod === 'MIXED' && cartTotal > 0 && (
              <div className="flex items-end gap-2 shrink-0 animate-in slide-in-from-left-2 duration-200">
                {([
                  { key: "CASH" as const,     label: "Efvo.",  icon: <Banknote size={12} /> },
                  { key: "CARD" as const,     label: "Tarj.",  icon: <CreditCard size={12} /> },
                  { key: "TRANSFER" as const, label: "Transf.", icon: <Building2 size={12} /> },
                ]).map(m => (
                  <div key={m.key}>
                    <div className="flex items-center gap-1 text-[9px] font-black text-app-text-muted uppercase tracking-widest mb-1">{m.icon}{m.label}</div>
                    <div className="relative">
                      <span className="absolute left-2 top-1/2 -translate-y-1/2 text-app-accent font-bold text-xs">$</span>
                      <input type="number" value={splitAmounts[m.key]}
                        onChange={(e) => setSplitAmounts(prev => ({ ...prev, [m.key]: e.target.value }))}
                        placeholder="0"
                        className="w-24 bg-app-bg border border-app-accent/30 rounded-lg pl-5 pr-2 py-1.5 text-right text-app-accent font-black text-sm focus:outline-none focus:ring-2 focus:ring-app-accent/20" />
                    </div>
                  </div>
                ))}
                <div className={`px-3 py-1.5 rounded-xl border mb-0.5 ${splitValid ? 'bg-emerald-500/10 border-emerald-500/20' : 'bg-rose-500/10 border-rose-500/20'}`}>
                  <div className={`text-[9px] font-black uppercase tracking-widest ${splitValid ? 'text-emerald-500' : 'text-rose-400'}`}>{splitValid ? 'Completo' : 'Falta'}</div>
                  <div className={`text-sm font-black ${splitValid ? 'text-emerald-500' : 'text-rose-400'}`}>${Math.abs(cartTotal - splitSum).toLocaleString()}</div>
                </div>
              </div>
            )}

            {/* A pagar + botón cobrar */}
            <div className="flex items-center gap-4 ml-auto shrink-0">
              <div className="text-right">
                <div className="text-[10px] font-black text-app-text-muted uppercase tracking-widest">A pagar</div>
                <div className="text-3xl font-black text-app-text">${cartTotal.toLocaleString()}</div>
              </div>
              <button onClick={handleCheckout}
                disabled={cart.length === 0 || isProcessing || (paymentMethod === 'CASH' && (parseFloat(cashReceived) < cartTotal || !cashReceived)) || (paymentMethod === 'CREDIT' && !selectedCustomer) || (paymentMethod === 'MIXED' && !splitValid) || (paymentMethod === 'STORE_CREDIT' && !storeCreditValid)}
                className={`px-8 py-4 rounded-xl font-black uppercase tracking-[0.2em] flex items-center gap-2 transition-all shadow-xl text-base ${cart.length === 0 || (paymentMethod === 'CASH' && parseFloat(cashReceived) < cartTotal) || (paymentMethod === 'CREDIT' && !selectedCustomer) || (paymentMethod === 'MIXED' && !splitValid) || (paymentMethod === 'STORE_CREDIT' && !storeCreditValid) ? 'bg-app-accent/5 text-app-text-muted cursor-not-allowed border border-app-border' : 'bg-app-accent hover:bg-app-accent-hover text-white shadow-app-accent/40 active:scale-95'}`}>
                {isProcessing ? <Loader2 size={22} className="animate-spin" /> : <CheckCircle2 size={22} />}
                {isProcessing ? "PROCESANDO..." : "COBRAR"}
              </button>
            </div>

          </div>
        </div>

      </div>

      {/* ── MODAL ESTADÍSTICAS DEL TURNO ── */}
      {showStats && !isCajero && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowStats(false)} />
          <div className="relative w-full max-w-sm bg-app-bg border border-app-border rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-app-accent/10 px-5 py-4 border-b border-app-border flex justify-between items-center">
              <div className="flex items-center gap-2">
                <TrendingUp size={16} className="text-app-accent" />
                <h3 className="text-sm font-black text-app-text uppercase tracking-widest">Estadísticas del Turno</h3>
              </div>
              <button onClick={() => setShowStats(false)} className="p-1.5 text-app-text-muted hover:text-app-text transition-colors rounded-lg hover:bg-app-card"><X size={18} /></button>
            </div>
            <div className="p-5 space-y-4">
              <div className="flex flex-col items-center gap-1 py-4 bg-app-card rounded-2xl border border-app-border">
                <span className="text-[10px] font-black uppercase tracking-widest text-app-text-muted">Total ventas del turno</span>
                <span className="text-4xl font-black text-app-text tracking-tight">{shiftStats ? cop(shiftStats.totalSales) : '$0'}</span>
                <div className="flex items-center gap-1.5 text-app-text-muted mt-1">
                  <Receipt size={12} />
                  <span className="text-[11px] font-bold">{shiftStats ? `${shiftStats.ticketsCount} ticket${shiftStats.ticketsCount !== 1 ? 's' : ''}` : '0 tickets'}</span>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: 'Efectivo', value: shiftStats?.cashSales ?? 0, color: 'text-emerald-400', icon: <Banknote size={14}/> },
                  { label: 'Tarjeta',  value: shiftStats?.cardSales ?? 0, color: 'text-blue-400',    icon: <CreditCard size={14}/> },
                  { label: 'Transf.',  value: shiftStats?.transferSales ?? 0, color: 'text-violet-400', icon: <Wallet size={14}/> },
                ].map(s => (
                  <div key={s.label} className="bg-app-card border border-app-border rounded-xl p-3 flex flex-col gap-1">
                    <div className={`flex items-center gap-1 ${s.color}`}>{s.icon}<span className="text-[9px] font-black uppercase tracking-widest">{s.label}</span></div>
                    <span className="text-base font-black text-app-text">{cop(s.value)}</span>
                  </div>
                ))}
              </div>
              {shiftStats && (
                <div className="grid grid-cols-2 gap-2">
                  <div className="bg-app-card border border-app-border rounded-xl p-3">
                    <div className="flex items-center gap-1 text-teal-400 mb-1"><ShoppingCart size={13}/><span className="text-[9px] font-black uppercase tracking-widest">Tienda</span></div>
                    <span className="text-base font-black text-app-text">{cop(shiftStats.totalNegocio ?? shiftStats.totalSales)}</span>
                  </div>
                  <div className="bg-app-card border border-app-border rounded-xl p-3">
                    <div className="flex items-center gap-1 text-amber-400 mb-1"><Layers size={13}/><span className="text-[9px] font-black uppercase tracking-widest">Consignación</span></div>
                    <span className="text-base font-black text-app-text">{cop(shiftStats.totalConsignment ?? 0)}</span>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      </div>{/* end height wrapper */}

      {/* Modal Facturas Pendientes */}
      {showPending && (
        <div className="fixed inset-0 z-[100] flex justify-center items-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={() => setShowPending(false)} />
          <div className="relative w-full max-w-md bg-app-bg rounded-2xl shadow-2xl border border-app-border flex flex-col max-h-[80vh] animate-in zoom-in duration-200">
            <div className="flex items-center justify-between p-5 border-b border-app-border">
              <div className="flex items-center gap-2">
                <Clock size={18} className="text-amber-400" />
                <h3 className="font-black text-app-text uppercase tracking-widest text-sm">Facturas Pendientes</h3>
              </div>
              <button onClick={() => setShowPending(false)} className="text-app-text-muted hover:text-app-text transition-colors">
                <X size={18} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-3">
              {pendingSales.length === 0 ? (
                <p className="text-center text-app-text-muted text-sm py-8 font-bold">No hay facturas pendientes</p>
              ) : pendingSales.map((sale: any) => (
                <div key={sale.id} className="bg-app-card border border-app-border rounded-xl p-4 flex flex-col gap-3">
                  <div className="flex justify-between items-start">
                    <div>
                      <p className="text-[10px] font-black text-app-text-muted uppercase tracking-widest">
                        {new Date(sale.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </p>
                      <p className="text-xs text-app-text-muted mt-1">
                        {sale.sale_items.length} producto{sale.sale_items.length !== 1 ? 's' : ''}
                      </p>
                      <div className="mt-1 space-y-0.5">
                        {sale.sale_items.slice(0, 3).map((item: any) => (
                          <p key={item.id} className="text-[10px] text-app-text-muted">
                            {item.products.name} × {Number(item.quantity)}
                          </p>
                        ))}
                        {sale.sale_items.length > 3 && (
                          <p className="text-[10px] text-app-text-muted italic">+{sale.sale_items.length - 3} más...</p>
                        )}
                      </div>
                    </div>
                    <span className="text-lg font-black text-app-text">${Number(sale.total).toLocaleString()}</span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={() => handleResumeSale(sale)}
                      className="flex-1 py-2.5 bg-app-accent hover:bg-app-accent-hover text-white font-black text-[10px] uppercase tracking-widest rounded-xl transition-all"
                    >
                      Reanudar
                    </button>
                    <button
                      onClick={() => handleDiscardPending(sale.id)}
                      className="px-3 py-2.5 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 font-black text-[10px] uppercase tracking-widest rounded-xl transition-all"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Modal Selector de Variante */}
      {variantPrompt && (
        <div className="fixed inset-0 z-[100] flex justify-center items-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={() => setVariantPrompt(null)} />
          <div className="relative w-full max-w-md bg-app-bg rounded-3xl shadow-2xl border border-app-border flex flex-col max-h-[80vh] animate-in zoom-in duration-200">
            <div className="flex items-center justify-between p-5 border-b border-app-border">
              <div>
                <div className="flex items-center gap-2 text-violet-400 mb-1">
                  <Layers size={16} />
                  <span className="text-[10px] font-black uppercase tracking-widest">Selecciona variante</span>
                </div>
                <h3 className="font-black text-app-text text-lg">{variantPrompt.product.name}</h3>
              </div>
              <button onClick={() => setVariantPrompt(null)} className="text-app-text-muted hover:text-app-text transition-colors">
                <X size={20} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto custom-scrollbar p-4 space-y-2">
              {variantPrompt.variants.filter(v => v.is_active).map(v => {
                const stock = v.stock[0]?.quantity ?? 0;
                const agotada = stock === 0;
                return (
                  <button
                    key={v.id}
                    onClick={() => !agotada && addVariantToCart(variantPrompt.product, v)}
                    disabled={agotada}
                    className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border transition-all text-left ${agotada ? 'opacity-40 cursor-not-allowed border-app-border bg-app-card' : 'border-app-border bg-app-card hover:border-violet-500/50 hover:bg-violet-500/5 active:scale-95'}`}
                  >
                    <div className="flex flex-col">
                      <span className="font-bold text-app-text text-sm">{variantLabel(v)}</span>
                      <span className="text-[10px] font-mono text-app-text-muted">{v.sku}</span>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      {discountActive && discountPercent > 0 && (
                        <span className="text-app-text-muted text-[10px] line-through">${Number(v.sale_price).toLocaleString()}</span>
                      )}
                      <span className="text-emerald-400 font-black">${withDiscount(Number(v.sale_price)).toLocaleString()}</span>
                      <span className={`text-[10px] font-black uppercase ${agotada ? 'text-rose-400' : 'text-app-text-muted'}`}>
                        {agotada ? 'Agotado' : `${stock} Un.`}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Modal de Pesaje (Modo Responsivo) */}
      {consignmentPrompt && (
        <div className="fixed inset-0 z-[100] flex justify-center items-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={() => setConsignmentPrompt(null)}></div>
          <div className="relative w-full max-w-sm bg-app-bg rounded-3xl shadow-2xl border border-app-border p-6 flex flex-col items-center animate-in zoom-in duration-300">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/10 text-amber-400 flex items-center justify-center mb-4 shadow-inner">
              <ShoppingCart size={32} />
            </div>
            <h2 className="text-xl font-black text-app-text text-center mb-1 tracking-tight">{consignmentPrompt.name}</h2>
            <p className="text-[10px] font-black uppercase text-center text-amber-400 mb-6 tracking-widest">Consignación — Ingresa el valor a cobrar</p>
            <div className="w-full relative mb-6">
              <span className="absolute left-5 top-1/2 -translate-y-1/2 text-app-text-muted font-black text-xl">$</span>
              <input
                type="number"
                step="100"
                autoFocus
                value={consignmentPrice}
                onChange={(e) => setConsignmentPrice(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') commitConsignmentSale(); }}
                className="w-full bg-amber-500/5 border border-amber-500/30 rounded-2xl pl-10 pr-4 py-5 text-center text-4xl font-black text-amber-400 placeholder-amber-400/20 focus:outline-none focus:ring-4 focus:ring-amber-500/10 shadow-inner"
                placeholder="0"
              />
            </div>
            <div className="flex gap-3 w-full">
              <button onClick={() => setConsignmentPrompt(null)} className="flex-1 py-4 rounded-xl border border-app-border text-app-text-muted font-black uppercase text-[10px] tracking-widest hover:text-app-text transition-colors">Cerrar</button>
              <button onClick={commitConsignmentSale} className="flex-1 py-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-white font-black uppercase text-[10px] tracking-widest transition-all shadow-lg shadow-amber-500/20">Agregar</button>
            </div>
          </div>
        </div>
      )}

      {weightPrompt && (
        <div className="fixed inset-0 z-[100] flex justify-center items-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={() => setWeightPrompt(null)}></div>
          <div className="relative w-full max-w-sm bg-app-bg rounded-3xl shadow-2xl border border-app-border p-6 flex flex-col items-center animate-in zoom-in duration-300">
            <div className="w-16 h-16 rounded-2xl bg-app-accent/10 text-app-accent flex items-center justify-center mb-4 shadow-inner">
              <ShoppingCart size={32} />
            </div>
            <h2 className="text-xl font-black text-app-text text-center mb-1 tracking-tight">{weightPrompt.name}</h2>
            <p className="text-[10px] font-black uppercase text-center text-app-text-muted mb-6 tracking-widest">Ingresa peso (Kg)</p>
            <div className="w-full relative mb-6">
              <input
                type="number"
                step="0.001"
                autoFocus
                value={weightInput}
                onChange={(e) => setWeightInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') commitWeightSale(); }}
                className="w-full bg-app-accent/5 border border-app-border rounded-2xl px-4 py-5 text-center text-4xl font-black text-app-accent placeholder-app-accent/10 focus:outline-none focus:ring-4 focus:ring-app-accent/10 shadow-inner"
                placeholder="0.000"
              />
              <span className="absolute right-5 top-1/2 -translate-y-1/2 text-app-text-muted font-black uppercase text-xs">Kg</span>
            </div>
            <div className="flex gap-3 w-full">
              <button onClick={() => setWeightPrompt(null)} className="flex-1 py-4 rounded-xl border border-app-border text-app-text-muted font-black uppercase text-[10px] tracking-widest hover:text-app-text transition-colors">Cerrar</button>
              <button onClick={commitWeightSale} className="flex-1 py-4 rounded-xl bg-app-accent hover:bg-app-accent-hover text-white font-black uppercase text-[10px] tracking-widest transition-all shadow-lg shadow-app-accent/20">Agregar</button>
            </div>
          </div>
        </div>
      )}
      {showDiscountModal && (
        <div className="fixed inset-0 z-[100] flex justify-center items-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={() => setShowDiscountModal(false)}></div>
          <div className="relative w-full max-w-sm bg-app-bg rounded-3xl shadow-2xl border border-app-border p-6 flex flex-col animate-in zoom-in duration-300">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/10 text-amber-400 flex items-center justify-center mb-4 shadow-inner self-center">
              <Percent size={32} />
            </div>
            <h2 className="text-xl font-black text-app-text text-center mb-1 tracking-tight">Descuento de toda la tienda</h2>
            <p className="text-[10px] font-black uppercase text-center text-app-text-muted mb-6 tracking-widest">Aplica a todos los productos, sin excepción</p>

            <div className="flex items-center justify-between bg-app-card border border-app-border rounded-2xl px-4 py-3 mb-4">
              <span className="text-sm font-bold text-app-text">Descuento activo</span>
              <button
                onClick={() => setDiscountDraftActive(v => !v)}
                className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${discountDraftActive ? 'bg-amber-500' : 'bg-app-border'}`}
              >
                <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${discountDraftActive ? 'translate-x-5' : 'translate-x-0'}`} />
              </button>
            </div>

            <div className="mb-6">
              <label className="block text-[10px] font-black uppercase text-app-text-muted tracking-widest mb-2">Porcentaje de descuento</label>
              <div className="relative">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={discountDraftPercent}
                  onChange={(e) => setDiscountDraftPercent(e.target.value)}
                  className="w-full bg-app-accent/5 border border-app-border rounded-2xl px-4 py-4 text-center text-3xl font-black text-amber-400 focus:outline-none focus:ring-4 focus:ring-amber-500/10 shadow-inner"
                  placeholder="0"
                />
                <span className="absolute right-5 top-1/2 -translate-y-1/2 text-app-text-muted font-black text-lg">%</span>
              </div>
            </div>

            <div className="flex gap-3 w-full">
              <button onClick={() => setShowDiscountModal(false)} className="flex-1 py-4 rounded-xl border border-app-border text-app-text-muted font-black uppercase text-[10px] tracking-widest hover:text-app-text transition-colors">Cancelar</button>
              <button
                onClick={async () => {
                  const pct = Math.min(100, Math.max(0, parseFloat(discountDraftPercent) || 0));
                  try {
                    await api.patch("/companies/discount", { active: discountDraftActive, percent: pct });
                    applyDiscountState(discountDraftActive, pct);
                    setShowDiscountModal(false);
                    fetchProducts();
                    toast.success(discountDraftActive ? `Descuento del ${pct}% activado para toda la tienda` : "Descuento desactivado");
                  } catch (e: any) {
                    toast.error(e.response?.data?.message || "No se pudo actualizar el descuento");
                  }
                }}
                className="flex-1 py-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-black uppercase text-[10px] tracking-widest transition-all shadow-lg shadow-amber-500/20"
              >
                Guardar
              </button>
            </div>
          </div>
        </div>
      )}
      {consignmentPrompt && (
        <div className="fixed inset-0 z-[100] flex justify-center items-center p-4">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={() => setConsignmentPrompt(null)}></div>
          <div className="relative w-full max-w-sm bg-app-bg rounded-3xl shadow-2xl border border-app-border p-6 flex flex-col items-center animate-in zoom-in duration-300">
            <div className="w-16 h-16 rounded-2xl bg-amber-500/10 text-amber-400 flex items-center justify-center mb-4 shadow-inner">
              <ShoppingCart size={32} />
            </div>
            <h2 className="text-xl font-black text-app-text text-center mb-1 tracking-tight">{consignmentPrompt.name}</h2>
            <p className="text-[10px] font-black uppercase text-center text-amber-400 mb-6 tracking-widest">Consignación — Ingresa el valor a cobrar</p>
            <div className="w-full relative mb-6">
              <span className="absolute left-5 top-1/2 -translate-y-1/2 text-app-text-muted font-black text-xl">$</span>
              <input
                type="number"
                step="100"
                autoFocus
                value={consignmentPrice}
                onChange={(e) => setConsignmentPrice(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') commitConsignmentSale(); }}
                className="w-full bg-amber-500/5 border border-amber-500/30 rounded-2xl pl-10 pr-4 py-5 text-center text-4xl font-black text-amber-400 placeholder-amber-400/20 focus:outline-none focus:ring-4 focus:ring-amber-500/10 shadow-inner"
                placeholder="0"
              />
            </div>
            <div className="flex gap-3 w-full">
              <button onClick={() => setConsignmentPrompt(null)} className="flex-1 py-4 rounded-xl border border-app-border text-app-text-muted font-black uppercase text-[10px] tracking-widest hover:text-app-text transition-colors">Cerrar</button>
              <button onClick={commitConsignmentSale} className="flex-1 py-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-white font-black uppercase text-[10px] tracking-widest transition-all shadow-lg shadow-amber-500/20">Agregar</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Impresión */}
      {printData && (
        <div className="fixed inset-0 z-[110] flex justify-center items-center p-4">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-md" />
          <div className="relative w-full max-w-sm bg-app-bg rounded-3xl shadow-2xl border border-app-border p-6 flex flex-col items-center gap-5 animate-in zoom-in duration-200">
            <div className="w-16 h-16 rounded-2xl bg-app-accent/10 text-app-accent flex items-center justify-center">
              <Receipt size={32} />
            </div>
            <div className="text-center">
              <h2 className="text-xl font-black text-app-text">¿Imprimir ticket?</h2>
              {formatSaleNumber(printData.saleNumber) && (
                <p className="text-[11px] font-mono font-black text-app-text-muted tracking-tighter mt-1">{formatSaleNumber(printData.saleNumber)}</p>
              )}
              <p className="text-app-text-muted text-sm mt-1">Total: <span className="text-app-accent font-black">{cop(printData.total)}</span></p>
            </div>
            {receiptInfo && (!receiptInfo.document_number || !receiptInfo.branch_name || !receiptInfo.address) && (
              <div className="w-full flex items-start gap-2 p-3 rounded-xl bg-amber-500/10 border border-amber-500/20">
                <AlertTriangle size={16} className="text-amber-400 shrink-0 mt-0.5" />
                <p className="text-[11px] text-amber-300/90 font-bold leading-snug">
                  Faltan datos en la factura: {[
                    !receiptInfo.document_number && "NIT",
                    !receiptInfo.branch_name && "sucursal",
                    !receiptInfo.address && "dirección",
                  ].filter(Boolean).join(", ")}. Complétalos en Mi Cuenta.
                </p>
              </div>
            )}
            <div className="flex items-center gap-2 w-full px-1">
              <label className="text-[10px] font-black text-app-text-muted uppercase tracking-widest whitespace-nowrap">Ancho papel</label>
              <div className="flex items-center gap-1 ml-auto">
                <input
                  type="number"
                  min={48} max={120}
                  value={paperWidth}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setPaperWidth(v);
                    localStorage.setItem(PAPER_WIDTH_KEY, String(v));
                  }}
                  className="w-16 bg-app-bg border border-app-border rounded-lg px-2 py-1 text-xs text-app-accent font-black text-center focus:outline-none focus:border-app-accent/50"
                />
                <span className="text-[10px] text-app-text-muted font-black">mm</span>
              </div>
            </div>
            <div className="flex gap-3 w-full">
              <button
                onClick={() => { setPrintData(null); toast.success("¡Venta registrada con éxito!"); }}
                className="flex-1 py-3 rounded-xl border border-app-border text-app-text-muted font-black text-[11px] uppercase tracking-widest hover:text-app-text transition-colors"
              >
                Omitir
              </button>
              <button
                onClick={() => {
                  const d = printData;
                  setPrintData(null);
                  toast.success("¡Venta registrada con éxito!");
                  // Si /companies/receipt-info no respondió, al menos el nombre
                  // de la empresa se recupera del JWT
                  const header: ReceiptHeader = {
                    document_number: receiptInfo?.document_number ?? null,
                    branch_name: receiptInfo?.branch_name ?? null,
                    address: receiptInfo?.address ?? null,
                    phone: receiptInfo?.phone ?? null,
                    company_name: receiptInfo?.company_name ?? user?.companyName ?? null,
                  };
                  const ok = printReceipt(header, {
                    saleNumber: d.saleNumber,
                    date: d.date,
                    items: d.items.map(i => ({
                      name: i.product.name,
                      variantLabel: i.variantLabel,
                      quantity: i.quantity,
                      price: i.customPrice,
                    })),
                    total: d.total,
                    paymentMethod: d.paymentMethod,
                    payments: d.payments,
                    change: d.change,
                    cashReceived: d.cashReceived,
                    customerName: d.customerName,
                    cashierName: user?.userName,
                    saleType: d.saleType,
                  }, paperWidth);
                  if (!ok) {
                    toast.warning("El navegador bloqueó la ventana de impresión. Puedes reimprimir desde Historial.");
                  }
                }}
                className="flex-1 py-3 rounded-xl bg-app-accent hover:bg-app-accent-hover text-white font-black text-[11px] uppercase tracking-widest transition-all shadow-lg shadow-app-accent/20"
              >
                Imprimir
              </button>
            </div>
          </div>
        </div>
      )}

    {showScanner && (
      <BarcodeScannerModal
        onScan={(code) => { setSearchQuery(code); setShowScanner(false); }}
        onClose={() => setShowScanner(false)}
      />
    )}

    {showCashPad && (
      <CashPadModal
        total={cartTotal}
        onConfirm={(received) => { setCashReceived(String(received)); setShowCashPad(false); }}
        onClose={() => setShowCashPad(false)}
        showBillImages={user?.companyId === 'f87452d7-6d54-4ccd-88f1-b99d597594d8'}
      />
    )}
    </>
  );
}
