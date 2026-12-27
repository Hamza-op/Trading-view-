import { Candle, InstrumentSpec, OrderSide, SymbolId, Timeframe } from './types';

export const TIMEFRAMES: Timeframe[] = ['1m', '3m', '5m', '15m', '30m', '1H', '4H', '1D', '1W', '1M'];

export const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '1m': 60,
  '3m': 180,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1H': 3600,
  '4H': 14400,
  '1D': 86400,
  '1W': 604800,
  '1M': 2592000,
};

export const INSTRUMENTS: Record<SymbolId, InstrumentSpec> = {
  'OANDA:XAUUSD': {
    id: 'OANDA:XAUUSD',
    ticker: 'XAU/USD',
    displayName: 'Gold Spot / US Dollar',
    description: 'OANDA:XAUUSD · 1 lot = 100 oz · $1.00 = 10 pips',
    assetClass: 'Metals',
    exchange: 'OANDA',
    decimals: 2,
    tickSize: 0.01,
    pipSize: 0.1, // $1.00 = 10 pips / 100 points
    pointValuePerLot: 100, // 100 oz * $1 move = $100 per lot
    contractSize: 100,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 2.5, // $0.25 spread
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.5,
    sessionProfile: 'fx',
    basePrice: 3654.19,
  },
  XAGUSD: {
    id: 'XAGUSD',
    ticker: 'XAG/USD',
    displayName: 'Silver Spot / US Dollar',
    description: 'XAGUSD · Silver Spot · 1 lot = 5,000 oz · $0.01 = 1 pip',
    assetClass: 'Metals',
    exchange: 'OANDA',
    decimals: 3,
    tickSize: 0.001,
    pipSize: 0.01,
    pointValuePerLot: 5000,
    contractSize: 5000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 3.0,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.5,
    sessionProfile: 'fx',
    basePrice: 32.5,
  },
  USOIL: {
    id: 'USOIL',
    ticker: 'USOIL',
    displayName: 'WTI Crude Oil / US Dollar',
    description: 'USOIL / WTI Crude · 1 lot = 1,000 barrels · $0.01 = 1 pip',
    assetClass: 'Commodities',
    exchange: 'TVC',
    decimals: 2,
    tickSize: 0.01,
    pipSize: 0.01,
    pointValuePerLot: 1000,
    contractSize: 1000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 3.0,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.5,
    sessionProfile: 'fx',
    basePrice: 70.0,
  },
  BTCUSD: {
    id: 'BTCUSD',
    ticker: 'BTC/USDT',
    displayName: 'Bitcoin / Tether (Binance Spot)',
    description: 'BTCUSDT · Binance 24/7 Spot (quoted in USDT) · 1 lot = 1 BTC',
    assetClass: 'Crypto',
    exchange: 'BINANCE',
    decimals: 2,
    tickSize: 0.01,
    pipSize: 1.0,
    pointValuePerLot: 1, // 1 BTC * $1 move = $1 per lot
    contractSize: 1,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 15.0,
    defaultCommissionPerLot: 5.0,
    defaultSlippagePips: 2.0,
    sessionProfile: '24/7',
    basePrice: 59840.0,
  },
  USTEC: {
    id: 'USTEC',
    ticker: 'USTEC 100',
    displayName: 'US Tech 100 Index (NAS100)',
    description: 'USTEC / NAS100 · NY Session Volume Profile · $1/pt per contract',
    assetClass: 'Indices',
    exchange: 'NASDAQ',
    decimals: 2,
    tickSize: 0.25,
    pipSize: 1.0,
    pointValuePerLot: 20, // Standard E-mini / CFD $20 per point (or 1 contract = $20/pt)
    contractSize: 20,
    minLot: 0.05,
    lotStep: 0.05,
    defaultSpreadPips: 1.5,
    defaultCommissionPerLot: 2.5,
    defaultSlippagePips: 0.5,
    sessionProfile: 'ny_index',
    basePrice: 26704.85,
  },
  US500: {
    id: 'US500',
    ticker: 'US500',
    displayName: 'US 500 Index (S&P 500)',
    description: 'US500 / SPX500 · NY Session · $50/pt per standard lot',
    assetClass: 'Indices',
    exchange: 'SP',
    decimals: 2,
    tickSize: 0.1,
    pipSize: 1.0,
    pointValuePerLot: 50,
    contractSize: 50,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.6,
    defaultCommissionPerLot: 2.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'ny_index',
    basePrice: 6000.0,
  },
  US30: {
    id: 'US30',
    ticker: 'US30',
    displayName: 'US Wall Street 30 Index (Dow Jones)',
    description: 'US30 / DJI · NY Session · $5/pt per standard lot',
    assetClass: 'Indices',
    exchange: 'OANDA',
    decimals: 2,
    tickSize: 1.0,
    pipSize: 1.0,
    pointValuePerLot: 5,
    contractSize: 5,
    minLot: 0.05,
    lotStep: 0.05,
    defaultSpreadPips: 2.0,
    defaultCommissionPerLot: 2.5,
    defaultSlippagePips: 0.5,
    sessionProfile: 'ny_index',
    basePrice: 44000.0,
  },
  DE30: {
    id: 'DE30',
    ticker: 'DE40',
    displayName: 'Germany 40 Index (DAX 40)',
    description: 'DE40 / GER40 / DAX · Frankfurt & London Session · €/$10/pt',
    assetClass: 'Indices',
    exchange: 'XETRA',
    decimals: 2,
    tickSize: 0.5,
    pipSize: 1.0,
    pointValuePerLot: 10,
    contractSize: 10,
    minLot: 0.1,
    lotStep: 0.1,
    defaultSpreadPips: 1.2,
    defaultCommissionPerLot: 2.0,
    defaultSlippagePips: 0.5,
    sessionProfile: 'eu_index',
    basePrice: 25489.9,
  },
  UK100: {
    id: 'UK100',
    ticker: 'UK100',
    displayName: 'UK 100 Index (FTSE 100)',
    description: 'UK100 / FTSE 100 · London Session · £10/pt (~$12.70/pt)',
    assetClass: 'Indices',
    exchange: 'TVC',
    decimals: 2,
    tickSize: 0.5,
    pipSize: 1.0,
    pointValuePerLot: 12.7,
    contractSize: 10,
    minLot: 0.1,
    lotStep: 0.1,
    defaultSpreadPips: 1.2,
    defaultCommissionPerLot: 2.0,
    defaultSlippagePips: 0.4,
    sessionProfile: 'eu_index',
    basePrice: 8500.0,
  },
  SPY: {
    id: 'SPY',
    ticker: 'SPY',
    displayName: 'SPDR S&P 500 ETF Trust',
    description: 'SPY · NYSE ARCA ETF · 1 lot = 100 shares · $0.10 = 1 pip',
    assetClass: 'ETFs',
    exchange: 'NYSE ARCA',
    decimals: 2,
    tickSize: 0.01,
    pipSize: 0.1,
    pointValuePerLot: 100,
    contractSize: 100,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.2,
    defaultCommissionPerLot: 1.0,
    defaultSlippagePips: 0.1,
    sessionProfile: 'ny_index',
    basePrice: 600.0,
  },
  VOO: {
    id: 'VOO',
    ticker: 'VOO',
    displayName: 'Vanguard S&P 500 ETF',
    description: 'VOO · NYSE ARCA ETF · 1 lot = 100 shares · $0.10 = 1 pip',
    assetClass: 'ETFs',
    exchange: 'NYSE ARCA',
    decimals: 2,
    tickSize: 0.01,
    pipSize: 0.1,
    pointValuePerLot: 100,
    contractSize: 100,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.2,
    defaultCommissionPerLot: 1.0,
    defaultSlippagePips: 0.1,
    sessionProfile: 'ny_index',
    basePrice: 550.0,
  },
  DIA: {
    id: 'DIA',
    ticker: 'DIA',
    displayName: 'SPDR Dow Jones Industrial Average ETF',
    description: 'DIA · NYSE ARCA ETF · 1 lot = 100 shares · $0.10 = 1 pip',
    assetClass: 'ETFs',
    exchange: 'NYSE ARCA',
    decimals: 2,
    tickSize: 0.01,
    pipSize: 0.1,
    pointValuePerLot: 100,
    contractSize: 100,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.3,
    defaultCommissionPerLot: 1.0,
    defaultSlippagePips: 0.1,
    sessionProfile: 'ny_index',
    basePrice: 440.0,
  },
  AGG: {
    id: 'AGG',
    ticker: 'AGG',
    displayName: 'iShares Core U.S. Aggregate Bond ETF',
    description: 'AGG · NYSE ARCA Bond ETF · 1 lot = 100 shares · $0.10 = 1 pip',
    assetClass: 'ETFs',
    exchange: 'NYSE ARCA',
    decimals: 2,
    tickSize: 0.01,
    pipSize: 0.1,
    pointValuePerLot: 100,
    contractSize: 100,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.2,
    defaultCommissionPerLot: 1.0,
    defaultSlippagePips: 0.1,
    sessionProfile: 'ny_index',
    basePrice: 98.0,
  },
  EURUSD: {
    id: 'EURUSD',
    ticker: 'EUR/USD',
    displayName: 'Euro / US Dollar',
    description: 'EURUSD · 1 standard lot = 100,000 units · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'OANDA',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 100000, // 1.0 price move * 100,000 units = $100,000 => 1 pip (0.0001) = $10
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.8,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 1.09378,
  },
  USDJPY: {
    id: 'USDJPY',
    ticker: 'USD/JPY',
    displayName: 'US Dollar / Japanese Yen',
    description: 'USDJPY · 3 decimals · 0.01 = 1 pip · Invertible to JPY/USD',
    assetClass: 'Forex',
    exchange: 'OANDA',
    decimals: 3,
    tickSize: 0.001,
    pipSize: 0.01,
    pointValuePerLot: 655, // Approx USD value per 1.0 JPY move at ~152.6 (100,000 / 152.6 = ~$655, so 1 pip 0.01 = ~$6.55)
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 1.0,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 159.555,
    supportsInvert: true,
    invertedTicker: 'JPY/USD',
    invertedName: 'Japanese Yen / US Dollar (Inverted)',
    invertedDecimals: 6,
  },
  NZDUSD: {
    id: 'NZDUSD',
    ticker: 'NZD/USD',
    displayName: 'New Zealand Dollar / US Dollar',
    description: 'NZDUSD · 1 standard lot = 100,000 units · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'OANDA',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 100000,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 1.2,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 0.59,
  },
  USDCAD: {
    id: 'USDCAD',
    ticker: 'USD/CAD',
    displayName: 'US Dollar / Canadian Dollar',
    description: 'USDCAD · 1 standard lot = 100,000 USD · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'OANDA',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 72500,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 1.2,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 1.38,
  },
  USDCHF: {
    id: 'USDCHF',
    ticker: 'USD/CHF',
    displayName: 'US Dollar / Swiss Franc',
    description: 'USDCHF · 1 standard lot = 100,000 USD · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'OANDA',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 113600,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 1.2,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 0.88,
  },
  EURGBP: {
    id: 'EURGBP',
    ticker: 'EUR/GBP',
    displayName: 'Euro / British Pound',
    description: 'EURGBP · 1 standard lot = 100,000 EUR · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'OANDA',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 127000,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 1.0,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 0.84,
  },
  'SAXO:XAUUSD': {
    id: 'SAXO:XAUUSD',
    ticker: 'XAU/USD',
    displayName: 'Gold Spot / US Dollar (Saxo)',
    description: 'SAXO:XAUUSD · Saxo Bank Spot Gold · 1 lot = 100 oz · $1.00 = 10 pips',
    assetClass: 'Metals',
    exchange: 'SAXO',
    decimals: 2,
    tickSize: 0.01,
    pipSize: 0.1,
    pointValuePerLot: 100,
    contractSize: 100,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 2.0,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.5,
    sessionProfile: 'fx',
    basePrice: 3654.19,
  },
  'SAXO:XAGUSD': {
    id: 'SAXO:XAGUSD',
    ticker: 'XAG/USD',
    displayName: 'Silver Spot / US Dollar (Saxo)',
    description: 'SAXO:XAGUSD · Saxo Bank Spot Silver · 1 lot = 5,000 oz · $0.01 = 1 pip',
    assetClass: 'Metals',
    exchange: 'SAXO',
    decimals: 3,
    tickSize: 0.001,
    pipSize: 0.01,
    pointValuePerLot: 5000,
    contractSize: 5000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 2.8,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.5,
    sessionProfile: 'fx',
    basePrice: 32.5,
  },
  'SAXO:USOIL': {
    id: 'SAXO:USOIL',
    ticker: 'USOIL',
    displayName: 'WTI Crude Oil CFD (Saxo)',
    description: 'SAXO:USOIL · Saxo Bank WTI Crude CFD · 1 lot = 1,000 barrels · $0.01 = 1 pip',
    assetClass: 'Commodities',
    exchange: 'SAXO',
    decimals: 2,
    tickSize: 0.01,
    pipSize: 0.01,
    pointValuePerLot: 1000,
    contractSize: 1000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 3.0,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.5,
    sessionProfile: 'fx',
    basePrice: 70.0,
  },
  'SAXO:EURUSD': {
    id: 'SAXO:EURUSD',
    ticker: 'EUR/USD',
    displayName: 'Euro / US Dollar (Saxo)',
    description: 'SAXO:EURUSD · Saxo Bank FX Spot · 1 standard lot = 100,000 EUR · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'SAXO',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 100000,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.7,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 1.09378,
  },
  'SAXO:GBPUSD': {
    id: 'SAXO:GBPUSD',
    ticker: 'GBP/USD',
    displayName: 'British Pound / US Dollar (Saxo)',
    description: 'SAXO:GBPUSD · Saxo Bank FX Spot · 1 standard lot = 100,000 GBP · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'SAXO',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 100000,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.9,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 1.275,
  },
  'SAXO:USDJPY': {
    id: 'SAXO:USDJPY',
    ticker: 'USD/JPY',
    displayName: 'US Dollar / Japanese Yen (Saxo)',
    description: 'SAXO:USDJPY · Saxo Bank FX Spot · 3 decimals · 0.01 = 1 pip · Invertible to JPY/USD',
    assetClass: 'Forex',
    exchange: 'SAXO',
    decimals: 3,
    tickSize: 0.001,
    pipSize: 0.01,
    pointValuePerLot: 655,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.9,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 159.555,
    supportsInvert: true,
    invertedTicker: 'JPY/USD',
    invertedName: 'Japanese Yen / US Dollar (Saxo Inverted)',
    invertedDecimals: 6,
  },
  'SAXO:AUDUSD': {
    id: 'SAXO:AUDUSD',
    ticker: 'AUD/USD',
    displayName: 'Australian Dollar / US Dollar (Saxo)',
    description: 'SAXO:AUDUSD · Saxo Bank FX Spot · 1 standard lot = 100,000 AUD · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'SAXO',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 100000,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.9,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 0.65,
  },
  'SAXO:NZDUSD': {
    id: 'SAXO:NZDUSD',
    ticker: 'NZD/USD',
    displayName: 'New Zealand Dollar / US Dollar (Saxo)',
    description: 'SAXO:NZDUSD · Saxo Bank FX Spot · 1 standard lot = 100,000 NZD · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'SAXO',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 100000,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 1.1,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 0.59,
  },
  'SAXO:USDCAD': {
    id: 'SAXO:USDCAD',
    ticker: 'USD/CAD',
    displayName: 'US Dollar / Canadian Dollar (Saxo)',
    description: 'SAXO:USDCAD · Saxo Bank FX Spot · 1 standard lot = 100,000 USD · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'SAXO',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 72500,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 1.1,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 1.38,
  },
  'SAXO:USDCHF': {
    id: 'SAXO:USDCHF',
    ticker: 'USD/CHF',
    displayName: 'US Dollar / Swiss Franc (Saxo)',
    description: 'SAXO:USDCHF · Saxo Bank FX Spot · 1 standard lot = 100,000 USD · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'SAXO',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 113600,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 1.1,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 0.88,
  },
  'SAXO:EURGBP': {
    id: 'SAXO:EURGBP',
    ticker: 'EUR/GBP',
    displayName: 'Euro / British Pound (Saxo)',
    description: 'SAXO:EURGBP · Saxo Bank FX Spot · 1 standard lot = 100,000 EUR · 0.0001 = 1 pip',
    assetClass: 'Forex',
    exchange: 'SAXO',
    decimals: 5,
    tickSize: 0.00001,
    pipSize: 0.0001,
    pointValuePerLot: 127000,
    contractSize: 100000,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.9,
    defaultCommissionPerLot: 3.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'fx',
    basePrice: 0.84,
  },
  'SAXO:US500': {
    id: 'SAXO:US500',
    ticker: 'US500',
    displayName: 'US 500 Index CFD (Saxo)',
    description: 'SAXO:US500 · Saxo Bank S&P 500 CFD · NY Session · $50/pt per standard lot',
    assetClass: 'Indices',
    exchange: 'SAXO',
    decimals: 2,
    tickSize: 0.1,
    pipSize: 1.0,
    pointValuePerLot: 50,
    contractSize: 50,
    minLot: 0.01,
    lotStep: 0.01,
    defaultSpreadPips: 0.5,
    defaultCommissionPerLot: 2.5,
    defaultSlippagePips: 0.2,
    sessionProfile: 'ny_index',
    basePrice: 6000.0,
  },
  'SAXO:US30': {
    id: 'SAXO:US30',
    ticker: 'US30',
    displayName: 'US Wall Street 30 Index CFD (Saxo)',
    description: 'SAXO:US30 · Saxo Bank Dow Jones 30 CFD · NY Session · $5/pt per standard lot',
    assetClass: 'Indices',
    exchange: 'SAXO',
    decimals: 2,
    tickSize: 1.0,
    pipSize: 1.0,
    pointValuePerLot: 5,
    contractSize: 5,
    minLot: 0.05,
    lotStep: 0.05,
    defaultSpreadPips: 1.8,
    defaultCommissionPerLot: 2.5,
    defaultSlippagePips: 0.5,
    sessionProfile: 'ny_index',
    basePrice: 44000.0,
  },
  'SAXO:NAS100': {
    id: 'SAXO:NAS100',
    ticker: 'NAS100',
    displayName: 'US Tech 100 Index CFD (Saxo)',
    description: 'SAXO:NAS100 · Saxo Bank Nasdaq 100 CFD · NY Session · $20/pt per standard lot',
    assetClass: 'Indices',
    exchange: 'SAXO',
    decimals: 2,
    tickSize: 0.25,
    pipSize: 1.0,
    pointValuePerLot: 20,
    contractSize: 20,
    minLot: 0.05,
    lotStep: 0.05,
    defaultSpreadPips: 1.2,
    defaultCommissionPerLot: 2.5,
    defaultSlippagePips: 0.5,
    sessionProfile: 'ny_index',
    basePrice: 26704.85,
  },
  'SAXO:DE40': {
    id: 'SAXO:DE40',
    ticker: 'DE40',
    displayName: 'Germany 40 Index CFD (Saxo)',
    description: 'SAXO:DE40 · Saxo Bank DAX 40 CFD · Frankfurt & London Session · €/$10/pt',
    assetClass: 'Indices',
    exchange: 'SAXO',
    decimals: 2,
    tickSize: 0.5,
    pipSize: 1.0,
    pointValuePerLot: 10,
    contractSize: 10,
    minLot: 0.1,
    lotStep: 0.1,
    defaultSpreadPips: 1.0,
    defaultCommissionPerLot: 2.0,
    defaultSlippagePips: 0.5,
    sessionProfile: 'eu_index',
    basePrice: 25489.9,
  },
  'SAXO:UK100': {
    id: 'SAXO:UK100',
    ticker: 'UK100',
    displayName: 'UK 100 Index CFD (Saxo)',
    description: 'SAXO:UK100 · Saxo Bank FTSE 100 CFD · London Session · £10/pt (~$12.70/pt)',
    assetClass: 'Indices',
    exchange: 'SAXO',
    decimals: 2,
    tickSize: 0.5,
    pipSize: 1.0,
    pointValuePerLot: 12.7,
    contractSize: 10,
    minLot: 0.1,
    lotStep: 0.1,
    defaultSpreadPips: 1.0,
    defaultCommissionPerLot: 2.0,
    defaultSlippagePips: 0.4,
    sessionProfile: 'eu_index',
    basePrice: 8500.0,
  },
};

export const INSTRUMENT_LIST: InstrumentSpec[] = Object.values(INSTRUMENTS);

/**
 * Strips broker namespace prefixes (`OANDA:`, `SAXO:`) and normalizes aliases (`DE40` -> `DE30`, `NAS100` -> `USTEC`)
 * so quote currency, margin, volume units, and JPY inversion work consistently across brokers.
 */
export function getBaseSymbolKey(symbol: SymbolId): string {
  const raw = symbol.includes(':') ? symbol.split(':')[1] : symbol;
  if (raw === 'DE40') return 'DE30';
  if (raw === 'NAS100') return 'USTEC';
  return raw;
}

export function isUsdJpySymbol(symbol: SymbolId): boolean {
  return getBaseSymbolKey(symbol) === 'USDJPY';
}

export function getEffectiveDecimals(symbol: SymbolId, invertJpyUsd = false): number {
  const spec = INSTRUMENTS[symbol];
  if (isUsdJpySymbol(symbol) && invertJpyUsd && spec.invertedDecimals) {
    return spec.invertedDecimals;
  }
  return spec.decimals;
}

export function getDisplayTicker(symbol: SymbolId, invertJpyUsd = false): string {
  const spec = INSTRUMENTS[symbol];
  if (isUsdJpySymbol(symbol) && invertJpyUsd && spec.invertedTicker) {
    return spec.invertedTicker;
  }
  return spec.ticker;
}

export function formatPrice(price: number, symbol: SymbolId, invertJpyUsd = false): string {
  if (!Number.isFinite(price)) return '—';
  const decimals = getEffectiveDecimals(symbol, invertJpyUsd);
  return price.toFixed(decimals);
}

/**
 * Splits a formatted price into TradingView-style Buy/Sell button segments:
 * `{ prefix, big, sup }` (e.g. `1.09384` -> `1.09` | `38` | `4`, `3652.32` -> `3652.` | `32` | ``).
 */
export function splitTradingViewPrice(
  price: number,
  symbol: SymbolId,
  invertJpyUsd = false
): { prefix: string; big: string; sup: string } {
  if (!Number.isFinite(price)) return { prefix: '—', big: '', sup: '' };
  const decimals = getEffectiveDecimals(symbol, invertJpyUsd);
  const str = price.toFixed(decimals);
  if (decimals >= 3) {
    return {
      prefix: str.slice(0, -3),
      big: str.slice(-3, -1),
      sup: str.slice(-1),
    };
  }
  if (decimals === 2) {
    return {
      prefix: str.slice(0, -2),
      big: str.slice(-2),
      sup: '',
    };
  }
  return { prefix: str, big: '', sup: '' };
}

export function priceToPips(priceDiff: number, symbol: SymbolId): number {
  const spec = INSTRUMENTS[symbol];
  return priceDiff / spec.pipSize;
}

export function pipsToPrice(pips: number, symbol: SymbolId): number {
  const spec = INSTRUMENTS[symbol];
  return pips * spec.pipSize;
}

/**
 * Invert USD/JPY candles to JPY/USD accurately:
 * invertedOpen = 1 / open
 * invertedClose = 1 / close
 * invertedHigh = 1 / low   (since 1/x is strictly decreasing for x > 0)
 * invertedLow = 1 / high
 */
export function invertCandles(candles: Candle[]): Candle[] {
  return candles.map((c) => {
    const safeOpen = Math.max(0.000001, c.open);
    const safeHigh = Math.max(0.000001, c.high);
    const safeLow = Math.max(0.000001, c.low);
    const safeClose = Math.max(0.000001, c.close);
    return {
      time: c.time,
      open: Number((1 / safeOpen).toFixed(6)),
      high: Number((1 / safeLow).toFixed(6)),
      low: Number((1 / safeHigh).toFixed(6)),
      close: Number((1 / safeClose).toFixed(6)),
      volume: c.volume,
    };
  });
}

/**
 * Dynamic USD value per 1.0 unit of price change per 1.0 standard lot.
 * Handles quote currency conversion accurately for USD-base FX pairs (USDJPY, USDCAD, USDCHF).
 */
export function getUsdPerPriceUnitPerLot(symbol: SymbolId, currentPrice: number): number {
  const spec = INSTRUMENTS[symbol];
  const base = getBaseSymbolKey(symbol);
  if (base === 'USDJPY' || base === 'USDCAD' || base === 'USDCHF') {
    const px = Number.isFinite(currentPrice) && currentPrice > 0 ? currentPrice : spec.basePrice;
    return spec.contractSize / Math.max(0.01, px);
  }
  return spec.pointValuePerLot;
}

export function getQuoteCurrency(symbol: SymbolId, invertJpyUsd = false): string {
  const base = getBaseSymbolKey(symbol);
  if (base === 'USDJPY') return invertJpyUsd ? 'USD' : 'JPY';
  if (base === 'DE30') return 'EUR';
  if (base === 'USDCAD') return 'CAD';
  if (base === 'USDCHF') return 'CHF';
  if (base === 'EURGBP' || base === 'UK100') return 'GBP';
  return 'USD';
}

/**
 * Computes exact USD P&L for a position given entry, exit, lots, and side.
 */
export function calculatePnlUsd(
  symbol: SymbolId,
  side: OrderSide,
  entryPrice: number,
  exitPrice: number,
  lots: number
): number {
  const priceDiff = side === 'buy' ? exitPrice - entryPrice : entryPrice - exitPrice;
  const usdPerUnit = getUsdPerPriceUnitPerLot(symbol, exitPrice);
  return priceDiff * usdPerUnit * lots;
}

/**
 * Auto Position Size Calculator using exact instrument contract specifications.
 */
export function calculatePositionSize(params: {
  symbol: SymbolId;
  accountBalance: number;
  riskMode: 'percent' | 'fixed';
  riskValue: number;
  entryPrice: number;
  stopLossPrice: number;
}): {
  lots: number;
  riskUsd: number;
  stopDistancePips: number;
  pipValuePerLotUsd: number;
} {
  const spec = INSTRUMENTS[params.symbol];
  const safeBalance = Number.isFinite(params.accountBalance) ? Math.max(0, params.accountBalance) : 0;
  const safeRiskVal = Number.isFinite(params.riskValue) ? Math.max(0, params.riskValue) : 0;
  const riskUsd =
    params.riskMode === 'percent'
      ? Math.max(0, (safeBalance * safeRiskVal) / 100)
      : safeRiskVal;

  const priceDist =
    Number.isFinite(params.entryPrice) && Number.isFinite(params.stopLossPrice)
      ? Math.abs(params.entryPrice - params.stopLossPrice)
      : 0;
  const stopDistancePips = priceDist / spec.pipSize;
  const usdPerPriceUnit = getUsdPerPriceUnitPerLot(params.symbol, params.entryPrice);
  const pipValuePerLotUsd = spec.pipSize * usdPerPriceUnit;

  if (!Number.isFinite(priceDist) || priceDist <= 0 || !Number.isFinite(usdPerPriceUnit) || usdPerPriceUnit <= 0) {
    return {
      lots: spec.minLot,
      riskUsd,
      stopDistancePips: 0,
      pipValuePerLotUsd,
    };
  }

  const rawLots = riskUsd / (priceDist * usdPerPriceUnit);
  if (!Number.isFinite(rawLots) || rawLots <= 0) {
    return {
      lots: spec.minLot,
      riskUsd,
      stopDistancePips: Number(stopDistancePips.toFixed(1)),
      pipValuePerLotUsd: Number(pipValuePerLotUsd.toFixed(2)),
    };
  }
  const steppedLots = Math.max(spec.minLot, Math.floor(rawLots / spec.lotStep + 1e-9) * spec.lotStep);
  return {
    lots: Number(steppedLots.toFixed(2)),
    riskUsd,
    stopDistancePips: Number(stopDistancePips.toFixed(1)),
    pipValuePerLotUsd: Number(pipValuePerLotUsd.toFixed(2)),
  };
}

const londonFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/London',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const nyFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

function getLocalMinutes(date: Date, formatter: Intl.DateTimeFormat): number {
  const parts = formatter.formatToParts(date);
  let hour = 0;
  let minute = 0;
  for (const p of parts) {
    if (p.type === 'hour') hour = Number(p.value) % 24;
    else if (p.type === 'minute') minute = Number(p.value);
  }
  return hour * 60 + minute;
}

/**
 * DST-aware trading session classifier using `Europe/London` and `America/New_York` timezones:
 * - New York: 08:00–17:00 America/New_York (takes precedence during London/NY overlap)
 * - London: 08:00–16:30 Europe/London (07:00 UTC in BST summer, 08:00 UTC in GMT winter)
 * - Asian: 00:00–08:00 UTC when London is not yet open
 * - Off-Session: outside Asian/London/NY active hours
 */
export function getTradingSession(timestampSec: number): 'Asian' | 'London' | 'New York' | 'Off-Session' {
  if (!Number.isFinite(timestampSec)) return 'Off-Session';
  const date = new Date(timestampSec * 1000);
  if (Number.isNaN(date.getTime())) return 'Off-Session';
  const nyMins = getLocalMinutes(date, nyFormatter);
  if (nyMins >= 8 * 60 && nyMins < 17 * 60) {
    return 'New York';
  }
  const lonMins = getLocalMinutes(date, londonFormatter);
  if (lonMins >= 8 * 60 && lonMins < 16 * 60 + 30) {
    return 'London';
  }
  const utcHour = date.getUTCHours();
  if (utcHour >= 0 && utcHour < 8) {
    return 'Asian';
  }
  return 'Off-Session';
}
