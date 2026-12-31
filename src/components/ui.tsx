import { Ionicons } from '@expo/vector-icons';
import { createContext, useContext, useRef, useState, type ComponentProps, type ComponentRef, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { battery as fmtBattery, initials } from '@/lib/format';
import { usePhoto } from '@/lib/photos';
import { radius, useColors } from '@/lib/theme';

export type IconName = ComponentProps<typeof Ionicons>['name'];

export function Avatar({
  id,
  name,
  color,
  size = 44,
  ring,
}: {
  /** whose photo to show; without one (or before it loads) it's their initials */
  id?: string | null;
  name: string;
  color: string;
  size?: number;
  ring?: string;
}) {
  const photo = usePhoto(id);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: color,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: ring ? 3 : 0,
        borderColor: ring,
        overflow: 'hidden',
      }}
    >
      {photo ? (
        <Image source={{ uri: photo }} style={{ width: '100%', height: '100%' }} fadeDuration={0} accessibilityLabel={name} />
      ) : (
        <Text style={{ color: '#fff', fontWeight: '700', fontSize: size * 0.38 }}>{initials(name)}</Text>
      )}
    </View>
  );
}

export function Button({
  title,
  onPress,
  variant = 'primary',
  icon,
  loading,
  disabled,
  style,
  color,
}: {
  title: string;
  onPress: () => void;
  /** text/icon colour override (e.g. white on a coloured background) */
  color?: string;
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost';
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  const bg = { primary: c.primary, secondary: c.primarySoft, danger: c.danger, ghost: 'transparent' }[variant];
  const fg = color ?? { primary: c.onPrimary, secondary: c.primary, danger: '#fff', ghost: c.primary }[variant];
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: bg, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <>
          {icon && <Ionicons name={icon} size={20} color={fg} style={{ marginRight: 8 }} />}
          <Text style={[styles.buttonText, { color: fg }]}>{title}</Text>
        </>
      )}
    </Pressable>
  );
}

/** true inside a sheet, where a white field would vanish into the white background */
export const OnCard = createContext(false);

export function Field({ label, ...props }: TextInputProps & { label?: string }) {
  const c = useColors();
  const onCard = useContext(OnCard);
  return (
    <View style={{ marginBottom: 14 }}>
      {label && <Text style={[styles.label, { color: c.textMuted }]}>{label}</Text>}
      <TextInput
        placeholderTextColor={c.textMuted}
        {...props}
        style={[styles.input, { backgroundColor: onCard ? c.input : c.card, color: c.text }, props.style]}
      />
    </View>
  );
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  return <View style={[styles.card, { backgroundColor: c.card }, style]}>{children}</View>;
}

export function Row({
  icon,
  iconColor,
  title,
  subtitle,
  right,
  onPress,
  danger,
}: {
  icon?: IconName;
  iconColor?: string;
  title: string;
  subtitle?: string;
  right?: ReactNode;
  onPress?: () => void;
  danger?: boolean;
}) {
  const c = useColors();
  const content = (
    <View style={styles.row}>
      {icon && (
        <View style={[styles.rowIcon, { backgroundColor: (iconColor ?? (danger ? c.danger : c.primary)) + '1A' }]}>
          <Ionicons name={icon} size={20} color={iconColor ?? (danger ? c.danger : c.primary)} />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={[styles.rowTitle, { color: danger ? c.danger : c.text }]}>{title}</Text>
        {!!subtitle && <Text style={[styles.rowSub, { color: c.textMuted }]}>{subtitle}</Text>}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color={c.textMuted} /> : null)}
    </View>
  );
  return onPress ? (
    <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
      {content}
    </Pressable>
  ) : (
    content
  );
}

export function ToggleRow(props: {
  icon?: IconName;
  title: string;
  subtitle?: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  const c = useColors();
  return (
    <Row
      icon={props.icon}
      title={props.title}
      subtitle={props.subtitle}
      right={
        <Switch
          value={props.value}
          onValueChange={props.onChange}
          trackColor={{ true: c.primary, false: c.border }}
          thumbColor="#fff"
        />
      }
    />
  );
}

export function SectionTitle({ children }: { children: ReactNode }) {
  const c = useColors();
  return <Text style={[styles.section, { color: c.text }]}>{children}</Text>;
}

export function Divider() {
  const c = useColors();
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.border, marginLeft: 56 }} />;
}

export function Empty({ icon, title, body, action }: { icon: IconName; title: string; body?: string; action?: ReactNode }) {
  const c = useColors();
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: c.primarySoft }]}>
        <Ionicons name={icon} size={34} color={c.primary} />
      </View>
      <Text style={[styles.emptyTitle, { color: c.text }]}>{title}</Text>
      {!!body && <Text style={[styles.emptyBody, { color: c.textMuted }]}>{body}</Text>}
      {action}
    </View>
  );
}

export function BatteryBadge({ level, charging }: { level: number | null | undefined; charging?: boolean | null }) {
  const c = useColors();
  if (level == null || level < 0) return null;
  const icon: IconName = charging
    ? 'battery-charging'
    : level > 0.6
      ? 'battery-full'
      : level > 0.25
        ? 'battery-half'
        : 'battery-dead';
  const color = level <= 0.15 && !charging ? c.danger : level <= 0.3 ? c.warning : c.accent;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Ionicons name={icon} size={16} color={color} />
      <Text style={{ color: c.textMuted, fontSize: 12, marginLeft: 3 }}>{fmtBattery(level)}</Text>
    </View>
  );
}

/** onCard: it sits on the page background, so it's white rather than grey */
export function Chip({ label, active, onCard, onPress }: { label: string; active?: boolean; onCard?: boolean; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
      style={[styles.chip, { backgroundColor: active ? c.primary : onCard ? c.card : c.input }]}
    >
      <Text style={{ color: active ? '#fff' : c.text, fontWeight: '700', fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    height: 54,
    borderRadius: 27,
    paddingHorizontal: 20,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 16, fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '600', marginBottom: 6 },
  input: { height: 54, borderRadius: radius.md, paddingHorizontal: 16, fontSize: 16 },
  card: { borderRadius: radius.lg, paddingHorizontal: 16, marginBottom: 16 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  rowIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontSize: 16, fontWeight: '600' },
  rowSub: { fontSize: 13, marginTop: 2 },
  section: { fontSize: 15, fontWeight: '800', letterSpacing: -0.1, marginBottom: 10, marginTop: 10, marginLeft: 6 },
  empty: { alignItems: 'center', padding: 32, gap: 10 },
  emptyIcon: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  emptyTitle: { fontSize: 18, fontWeight: '700', textAlign: 'center' },
  emptyBody: { fontSize: 15, textAlign: 'center', lineHeight: 21, marginBottom: 8 },
  chip: { paddingHorizontal: 15, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 20, paddingBottom: 14 },
  headerTitle: { fontSize: 30, fontWeight: '800', letterSpacing: -0.8 },
  headerSub: { fontSize: 14, marginTop: 2, fontWeight: '500' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 42, paddingHorizontal: 16, borderRadius: 21 },
  badge: { position: 'absolute', top: 2, right: 2, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: '#EF4444', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#fff' },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  codeRow: { flexDirection: 'row', justifyContent: 'center', gap: 8, marginVertical: 8 },
  codeBox: { width: 44, height: 56, borderRadius: 14, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  codeDigit: { fontSize: 26, fontWeight: '800' },
  hiddenInput: { position: 'absolute', opacity: 0, width: 1, height: 1 },
});

/** Big page title used at the top of each tab. */
export function ScreenHeader({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top + 12, backgroundColor: c.bg }]}>
      <View style={{ flex: 1 }}>
        <Text style={[styles.headerTitle, { color: c.text }]} numberOfLines={1}>
          {title}
        </Text>
        {!!subtitle && (
          <Text style={[styles.headerSub, { color: c.textMuted }]} numberOfLines={1}>
            {subtitle}
          </Text>
        )}
      </View>
      {right ? <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>{right}</View> : null}
    </View>
  );
}

/** Compact pill button for headers and toolbars. */
export function PillButton({
  icon,
  label,
  onPress,
  tone = 'soft',
}: {
  icon?: IconName;
  label: string;
  onPress: () => void;
  tone?: 'soft' | 'solid' | 'danger';
}) {
  const c = useColors();
  const bg = tone === 'solid' ? c.primary : tone === 'danger' ? c.danger : c.primarySoft;
  const fg = tone === 'soft' ? c.primary : '#fff';
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [styles.pill, { backgroundColor: bg, opacity: pressed ? 0.8 : 1 }]}
    >
      {icon && <Ionicons name={icon} size={17} color={fg} />}
      <Text style={{ color: fg, fontWeight: '800', fontSize: 14 }}>{label}</Text>
    </Pressable>
  );
}

/** Round icon-only button. */
export function IconButton({
  icon,
  onPress,
  label,
  size = 44,
  color,
  background,
  badge,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  size?: number;
  color?: string;
  background?: string;
  badge?: number;
}) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: background ?? c.card,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <Ionicons name={icon} size={size * 0.48} color={color ?? c.primary} />
      {!!badge && badge > 0 && (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{badge > 9 ? '9+' : badge}</Text>
        </View>
      )}
    </Pressable>
  );
}

/** Six boxes for a 6-digit family code. Calls onComplete when all digits are in. */
export function CodeInput({
  value,
  onChange,
  onComplete,
  autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onComplete?: (v: string) => void;
  autoFocus?: boolean;
}) {
  const c = useColors();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  return (
    <Pressable onPress={() => input.current?.focus()} style={styles.codeRow} accessibilityLabel="Family code">
      {Array.from({ length: 6 }, (_, i) => {
        const active = focused && i === Math.min(value.length, 5);
        return (
          <View
            key={i}
            style={[
              styles.codeBox,
              { backgroundColor: c.input, borderColor: active ? c.primary : value[i] ? c.border : 'transparent', marginLeft: i === 3 ? 14 : 0 },
            ]}
          >
            <Text style={[styles.codeDigit, { color: c.text }]}>{value[i] ?? ''}</Text>
          </View>
        );
      })}
      <TextInput
        ref={input}
        value={value}
        onChangeText={(t) => {
          const v = t.replace(/[^0-9]/g, '').slice(0, 6);
          onChange(v);
          if (v.length === 6) onComplete?.(v);
        }}
        keyboardType="number-pad"
        autoFocus={autoFocus}
        maxLength={6}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={styles.hiddenInput}
        caretHidden
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
      />
    </Pressable>
  );
}
