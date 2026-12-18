import {
  ArrowLeft, ArrowRight, Bell, BellOff, Calendar, CalendarDays, Camera,
  Check, CircleAlert, CircleHelp, CircleUser, CreditCard, Download, Ellipsis,
  EllipsisVertical, Eye, EyeOff, FastForward, Folder, Heart, House,
  Image, Info, Lock, LockOpen, Mail, MapPin, Menu,
  Paperclip, Pause, Pencil, Phone, Play, Plus, Printer,
  RefreshCw, Rewind, Search, Send, Settings, Share2, ShoppingCart,
  SkipBack, SkipForward, Square, Star, StarHalf, Trash2, TriangleAlert,
  Upload, User, Volume, Volume1, Volume2, VolumeX, X,
} from 'lucide-react'
import { createComponentImplementation } from '@a2ui/react'
import { IconApi } from '@a2ui/web_core/catalogs/basic/v1'

const icons = {
  accountCircle: CircleUser,
  add: Plus,
  arrowBack: ArrowLeft,
  arrowForward: ArrowRight,
  attachFile: Paperclip,
  calendarToday: CalendarDays,
  call: Phone,
  camera: Camera,
  check: Check,
  close: X,
  delete: Trash2,
  download: Download,
  edit: Pencil,
  event: Calendar,
  error: CircleAlert,
  fastForward: FastForward,
  favorite: Heart,
  favoriteOff: Heart,
  folder: Folder,
  help: CircleHelp,
  home: House,
  info: Info,
  locationOn: MapPin,
  lock: Lock,
  lockOpen: LockOpen,
  mail: Mail,
  menu: Menu,
  moreVert: EllipsisVertical,
  moreHoriz: Ellipsis,
  notificationsOff: BellOff,
  notifications: Bell,
  pause: Pause,
  payment: CreditCard,
  person: User,
  phone: Phone,
  photo: Image,
  play: Play,
  print: Printer,
  refresh: RefreshCw,
  rewind: Rewind,
  search: Search,
  send: Send,
  settings: Settings,
  share: Share2,
  shoppingCart: ShoppingCart,
  skipNext: SkipForward,
  skipPrevious: SkipBack,
  star: Star,
  starHalf: StarHalf,
  starOff: Star,
  stop: Square,
  upload: Upload,
  visibility: Eye,
  visibilityOff: EyeOff,
  volumeDown: Volume1,
  volumeMute: Volume,
  volumeOff: VolumeX,
  volumeUp: Volume2,
  warning: TriangleAlert,
}

export const icon = createComponentImplementation(IconApi, ({ props: { name } }) => {
  if (typeof name === 'string' && Object.hasOwn(icons, name)) {
    const Glyph = icons[name as keyof typeof icons]
    return <Glyph aria-hidden="true" size="1.25em"
      fill={name === 'favorite' || name === 'star' ? 'currentColor' : 'none'} />
  }
  if (name && typeof name === 'object' && 'svgPath' in name && typeof name.svgPath === 'string') {
    return <svg aria-hidden="true" width="1.25em" height="1.25em" viewBox="0 0 24 24">
      <path fill="currentColor" d={name.svgPath} />
    </svg>
  }
  return null
})
