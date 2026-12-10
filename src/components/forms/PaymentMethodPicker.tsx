import React, { useMemo, useState } from 'react';
import {
  Alert,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import {
  BUILTIN_PAYMENT_METHODS,
  getPaymentMethodEmoji,
  isBuiltinPaymentMethod,
} from '../../services/paymentMethods';
import { ThemeColors } from '../../theme/tokens';

interface PaymentMethodPickerProps {
  value?: string;
  onChange: (method: string | undefined) => void;
  customMethods?: string[];
  onAddCustom?: (label: string) => void;
  onRemoveCustom?: (label: string) => void;
  label?: string;
  compact?: boolean;
}

/**
 * Optional 1-tap Payment Method selector with built-in chips (Card, Forex Card, UPI, Cash, Bank)
 * plus reusable custom card labels (e.g. "HDFC Forex", "Amex") remembered across trips.
 */
export const PaymentMethodPicker: React.FC<PaymentMethodPickerProps> = ({
  value,
  onChange,
  customMethods = [],
  onAddCustom,
  onRemoveCustom,
  label = 'Payment Method (Optional)',
  compact = false,
}) => {
  const { colors } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [adding, setAdding] = useState(false);
  const [draftLabel, setDraftLabel] = useState('');

  const allOptions = useMemo(() => {
    const out: Array<{ label: string; emoji: string; isCustom: boolean }> = BUILTIN_PAYMENT_METHODS.map(
      (p) => ({
        label: p.label,
        emoji: p.emoji,
        isCustom: false,
      })
    );
    const seen = new Set(out.map((o) => o.label.toLowerCase()));
    for (const custom of customMethods) {
      const clean = custom.trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        label: clean,
        emoji: getPaymentMethodEmoji(clean),
        isCustom: true,
      });
    }
    // If current value is a custom label not yet in customMethods, still show it selected
    const cur = (value || '').trim();
    if (cur && !seen.has(cur.toLowerCase())) {
      out.push({
        label: cur,
        emoji: getPaymentMethodEmoji(cur),
        isCustom: !isBuiltinPaymentMethod(cur),
      });
    }
    return out;
  }, [customMethods, value]);

  const activeKey = (value || '').trim().toLowerCase();

  const handleSaveCustom = () => {
    const clean = draftLabel.trim().slice(0, 32);
    if (!clean) {
      setAdding(false);
      return;
    }
    onAddCustom?.(clean);
    onChange(clean);
    setDraftLabel('');
    setAdding(false);
  };

  const confirmRemoveCustom = (customLabel: string) => {
    if (!onRemoveCustom) return;
    Alert.alert(
      'Remove saved card?',
      `Remove "${customLabel}" from your quick chips? Existing spends will keep their label.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => {
            onRemoveCustom(customLabel);
            if (activeKey === customLabel.toLowerCase()) {
              onChange(undefined);
            }
          },
        },
      ]
    );
  };

  return (
    <View style={[styles.wrap, compact && styles.wrapCompact]}>
      {label ? (
        <View style={styles.headerRow}>
          <Text style={styles.label}>{label}</Text>
          {value ? (
            <TouchableOpacity onPress={() => onChange(undefined)}>
              <Text style={styles.clearText}>Clear</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      <View style={styles.chipsRow}>
        {allOptions.map((opt) => {
          const active = activeKey === opt.label.toLowerCase();
          return (
            <TouchableOpacity
              key={opt.label}
              onPress={() => onChange(active ? undefined : opt.label)}
              onLongPress={opt.isCustom ? () => confirmRemoveCustom(opt.label) : undefined}
              style={[styles.chip, active && styles.chipActive]}
              activeOpacity={0.82}
            >
              <Text style={styles.chipEmoji}>{opt.emoji}</Text>
              <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                {opt.label}
              </Text>
            </TouchableOpacity>
          );
        })}

        {onAddCustom && !adding && (
          <TouchableOpacity
            onPress={() => setAdding(true)}
            style={styles.addChip}
            activeOpacity={0.82}
          >
            <Text style={styles.addChipText}>+ Add Card</Text>
          </TouchableOpacity>
        )}
      </View>

      {adding && (
        <View style={styles.addRow}>
          <TextInput
            value={draftLabel}
            onChangeText={setDraftLabel}
            placeholder="e.g. HDFC Forex, Amex, ICICI"
            placeholderTextColor={colors.inkSoft}
            maxLength={32}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={handleSaveCustom}
            style={styles.addInput}
          />
          <TouchableOpacity onPress={handleSaveCustom} style={styles.saveBtn} activeOpacity={0.85}>
            <Text style={styles.saveBtnText}>Save</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => {
              setAdding(false);
              setDraftLabel('');
            }}
            style={styles.cancelBtn}
          >
            <Text style={styles.cancelBtnText}>✕</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
};

const createStyles = (COLORS: ThemeColors) =>
  StyleSheet.create({
    wrap: {
      marginTop: 10,
      marginBottom: 4,
    },
    wrapCompact: {
      marginTop: 6,
      marginBottom: 2,
    },
    headerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 6,
    },
    label: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.inkMuted,
    },
    clearText: {
      fontSize: 11,
      fontWeight: '700',
      color: COLORS.coral,
    },
    chipsRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 7,
      alignItems: 'center',
    },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: COLORS.cardWarm,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    chipActive: {
      backgroundColor: COLORS.indigo,
      borderColor: COLORS.indigo,
    },
    chipEmoji: {
      fontSize: 13,
      includeFontPadding: false,
    },
    chipText: {
      fontSize: 12,
      fontWeight: '700',
      color: COLORS.ink,
      includeFontPadding: false,
    },
    chipTextActive: {
      color: '#FFFFFF',
    },
    addChip: {
      backgroundColor: COLORS.surfaceMuted,
      borderWidth: 1,
      borderColor: COLORS.border,
      borderStyle: 'dashed',
      borderRadius: 999,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    addChipText: {
      fontSize: 12,
      fontWeight: '800',
      color: COLORS.indigo,
      includeFontPadding: false,
    },
    addRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginTop: 8,
    },
    addInput: {
      flex: 1,
      backgroundColor: COLORS.cardWarm,
      borderWidth: 1,
      borderColor: COLORS.indigo,
      borderRadius: 10,
      paddingHorizontal: 10,
      paddingVertical: 8,
      fontSize: 13,
      fontWeight: '600',
      color: COLORS.ink,
    },
    saveBtn: {
      backgroundColor: COLORS.indigo,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    saveBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: '#FFFFFF',
    },
    cancelBtn: {
      padding: 8,
    },
    cancelBtnText: {
      fontSize: 13,
      fontWeight: '800',
      color: COLORS.inkSoft,
    },
  });
