// app/components/ui/Icone.tsx
// Ícones de linha do sistema (2026-12-16), no lugar dos emojis que serviam de
// ícone. Os catálogos (hubsCatalogo, Indicadores etc.) continuam guardando o
// emoji como "nome" do ícone — a aba Ordem dos Hubs e as mensagens de WhatsApp
// seguem iguais —, e a tela troca pelo desenho de linha na hora de mostrar.
// Emoji sem par no mapa aparece como está (nada some).
import type { ReactNode } from 'react';
import type { LucideIcon, LucideProps } from 'lucide-react';
import {
  AlarmClock, Archive, Boxes, Contact, ArrowDown, ArrowLeft, ArrowLeftRight, ArrowRight, ArrowUp, ArrowUpDown,
  ArrowUpRight, Ban, Banknote, BarChart3, Bell, BellOff, BookOpen, Briefcase, Building2, Bus,
  Cake, Calculator, Calendar, CalendarDays, Camera, Car, Check, CheckCircle2, Circle,
  Clapperboard, ClipboardList, Clock, Cloud, Coins, Compass, CornerUpRight, CreditCard,
  Dices, DollarSign, Download, ExternalLink, Eye, EyeOff, Factory, FileEdit, FileText, Flag,
  FlaskConical, Folder, FolderOpen, Gift, Globe, GraduationCap, Hammer, Hand, Handshake,
  HardHat, Hash, Headphones, Heart, HelpCircle, Home, Hourglass, IdCard, Image, Inbox, Info,
  KeyRound, Landmark, Library, LifeBuoy, Lightbulb, Link2, Lock, LockKeyhole, Mail, MailOpen,
  MapPin, Megaphone, Menu, MessageSquare, Monitor, Moon, OctagonX, Package, Paperclip,
  PartyPopper, Pause, Pencil, Signature, Phone, PhoneOff, Pin, Play, Plug, Plus, Printer,
  Puzzle, Receipt, Recycle, RefreshCw, Repeat, Route, Save, Scale, ScrollText, Search, Send,
  Settings, Shield, ShoppingCart, Siren, SlidersHorizontal, Smartphone, Sparkles, Sprout,
  Square, SquareCheck, Star, Stethoscope, Sun, Tag, Target, Tent, Timer, Trash2, TreePalm,
  TreePine, TrendingDown, TrendingUp, TriangleAlert, Truck, Tv, Unlock, Upload, User, UserCog,
  Users, Video, Wallet, Wrench, X, XCircle, Zap,
} from 'lucide-react';

// Chave = emoji sem o seletor de variação (U+FE0F).
const MAPA: Record<string, LucideIcon> = {
  // avisos e situação
  '⚠': TriangleAlert, '⏳': Hourglass, '✅': CheckCircle2, '✔': Check, '☑': SquareCheck, '☐': Square,
  '❌': XCircle, '✖': X, '⛔': OctagonX, '🚫': Ban, 'ℹ': Info, '❓': HelpCircle, '🚨': Siren,
  '🟢': Circle, '🟡': Circle, '⬜': Square, '★': Star, '⭐': Star, '✨': Sparkles, '🆕': Sparkles,
  // ações
  '🔍': Search, '🔎': Search, '⬇': Download, '⬆': Upload, '🔄': RefreshCw, '🔁': Repeat, '♻': Recycle,
  '📤': Upload, '📥': Download, '💾': Save, '➕': Plus, '✏': Pencil, '✎': Pencil, '📝': FileEdit,
  '🖨': Printer, '🗑': Trash2, '📎': Paperclip, '🔗': Link2, '↗': ArrowUpRight, '↪': CornerUpRight,
  '⬅': ArrowLeft, '◀': ArrowLeft, '➡': ArrowRight, '▶': Play, '⏸': Pause, '⏹': Square,
  '↔': ArrowLeftRight, '↕': ArrowUpDown, '👁': Eye, '🙈': EyeOff, '✍': Signature, '📌': Pin,
  '⚡': Zap, '🔌': Plug, '📡': Send, '📨': Send, '📩': MailOpen, '✉': Mail, '📧': Mail, '📣': Megaphone,
  '💬': MessageSquare, '📞': Phone, '📵': PhoneOff, '📲': Smartphone, '📱': Smartphone, '☰': Menu,
  '🙋': Hand, '🙌': Hand, '🎲': Dices, '🔢': Hash, '🧮': Calculator, '🎯': Target,
  // segurança
  '🔒': Lock, '🔐': LockKeyhole, '🔏': LockKeyhole, '🔓': Unlock, '🔑': KeyRound, '🛡': Shield,
  // documentos e arquivos
  '📄': FileText, '📃': FileText, '🧾': Receipt, '📋': ClipboardList, '📁': Folder, '📂': FolderOpen,
  '🗂': FolderOpen, '🗄': Archive, '📜': ScrollText, '📗': BookOpen, '📘': BookOpen, '📖': BookOpen,
  '📚': Library, '🪪': IdCard, '🏷': Tag, '🖼': Image, '📷': Camera, '📸': Camera, '🎥': Video,
  '🎬': Clapperboard, '📊': BarChart3, '📈': TrendingUp, '📉': TrendingDown,
  // dinheiro
  '💰': Wallet, '💸': Banknote, '💵': Banknote, '💲': DollarSign, '💳': CreditCard, '🏦': Landmark,
  '🏛': Landmark, '⚖': Scale, '🪙': Coins, '🛒': ShoppingCart,
  // empresas e pessoas
  '🏭': Factory, '🏢': Building2, '🏠': Home, '🤝': Handshake, '👤': User, '👥': Users, '🧑': User,
  '🧑‍💼': UserCog, '👷': Contact, '👷‍♂': HardHat, '🗃': Boxes, '💼': Briefcase, '🎓': GraduationCap,
  '🩺': Stethoscope, '❤': Heart, '🎧': Headphones,
  // tempo
  '📅': Calendar, '📆': Calendar, '🗓': CalendarDays, '🕒': Clock, '🕐': Clock, '⏰': AlarmClock,
  '⏱': Timer, '🔔': Bell, '🔕': BellOff, '🎂': Cake, '🎁': Gift, '🎉': PartyPopper, '🎊': PartyPopper,
  '🥳': PartyPopper, '🎈': PartyPopper, '🏖': TreePalm, '🌴': TreePalm, '🎄': TreePine,
  '☀': Sun, '🌙': Moon, '🌱': Sprout,
  // frota e operação
  '🚚': Truck, '🚛': Truck, '⛟': Truck, '🚙': Car, '🚗': Car, '🚐': Bus, '🚌': Bus, '🏍': Car,
  '📦': Package, '📍': MapPin, '🛣': Route, '🧭': Compass, '🎪': Tent, '🔧': Wrench, '🛠': Hammer,
  '⚙': Settings, '🎛': SlidersHorizontal, '🧩': Puzzle, '🧪': FlaskConical, '🛟': LifeBuoy,
  '💡': Lightbulb, '🌐': Globe, '☁': Cloud, '🖥': Monitor, '📺': Tv, '🎮': Flag,
};

export function normalizarEmoji(emoji: string): string {
  return emoji.replace(/️/g, '').trim();
}

/** O desenho de linha que corresponde ao emoji, ou null se não houver. */
export function iconeDoEmoji(emoji: string | null | undefined): LucideIcon | null {
  if (!emoji) return null;
  return MAPA[normalizarEmoji(emoji)] ?? null;
}

/**
 * Mostra o ícone de linha do emoji informado. Tamanho padrão acompanha a letra
 * em volta (1.15em), alinhado ao texto; a cor também vem do texto
 * (currentColor). Sem par no mapa, mostra o emoji; vazio, não mostra nada.
 */
export const ICONE_NO_TEXTO = 'inline-block h-[1.15em] w-[1.15em] shrink-0 align-[-0.2em]';
export function Icone({ emoji, className = ICONE_NO_TEXTO, strokeWidth = 1.75, ...resto }: { emoji?: string | null } & Omit<LucideProps, 'ref'>) {
  if (!emoji) return null;
  const Desenho = iconeDoEmoji(emoji);
  if (!Desenho) return <span className="leading-none" aria-hidden>{emoji}</span>;
  return <Desenho className={className} strokeWidth={strokeWidth} aria-hidden {...resto} />;
}

const SEGMENTADOR = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('pt', { granularity: 'grapheme' }) : null;

/**
 * Para rótulos que chegam como texto (título de janela, aba, cabeçalho): troca
 * cada emoji que tem desenho pelo ícone de linha e mantém o resto do texto.
 * Qualquer coisa que não seja string passa direto.
 */
export function comIcones(conteudo: ReactNode): ReactNode {
  if (typeof conteudo !== 'string' || !SEGMENTADOR || !/\p{Extended_Pictographic}/u.test(conteudo)) return conteudo;
  const partes: ReactNode[] = [];
  let texto = '';
  let i = 0;
  for (const { segment } of SEGMENTADOR.segment(conteudo)) {
    if (/\p{Extended_Pictographic}/u.test(segment) && iconeDoEmoji(segment)) {
      if (texto) partes.push(texto);
      texto = '';
      partes.push(<Icone key={`i${i++}`} emoji={segment} />);
    } else texto += segment;
  }
  if (texto) partes.push(texto);
  return <>{partes}</>;
}
