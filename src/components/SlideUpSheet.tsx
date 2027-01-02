import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useApp } from '../context/AppContext';
import { FONTS } from '../theme';
import { CloseIcon } from './VectorIcons';

interface SlideUpSheetProps {
  visible: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  scrollEnabled?: boolean;
  fullHeight?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

export const SlideUpSheet: React.FC<SlideUpSheetProps> = ({
  visible,
  title,
  subtitle,
  onClose,
  scrollEnabled = true,
  fullHeight = false,
  footer,
  children,
}) => {
  const { colors } = useApp();
  const { height: windowHeight } = useWindowDimensions();

  const sheetHeightStyle = fullHeight
    ? { height: Math.round(windowHeight * 0.9) }
    : { maxHeight: Math.round(windowHeight * 0.86) };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View
          style={[
            styles.sheet,
            sheetHeightStyle,
            {
              backgroundColor: colors.surface,
              borderColor: colors.borderStrong,
            },
          ]}
        >
          <View
            style={[styles.handle, { backgroundColor: colors.borderStrong }]}
          />
          <View style={styles.headerRow}>
            <View style={styles.headerTextCol}>
              <Text
                style={[styles.title, { color: colors.text }]}
                numberOfLines={1}
              >
                {title}
              </Text>
              {subtitle ? (
                <Text
                  style={[styles.subtitle, { color: colors.textMuted }]}
                  numberOfLines={1}
                >
                  {subtitle}
                </Text>
              ) : null}
            </View>
            <TouchableOpacity
              onPress={onClose}
              accessibilityLabel="Close sheet"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              style={[
                styles.closeCircle,
                {
                  backgroundColor: colors.surfaceElevated,
                  borderColor: colors.border,
                },
              ]}
            >
              <CloseIcon size={14} color={colors.textMuted} />
            </TouchableOpacity>
          </View>

          <ScrollView
            style={fullHeight ? styles.bodyFill : styles.bodyShrink}
            contentContainerStyle={styles.bodyContent}
            showsVerticalScrollIndicator={fullHeight}
            scrollEnabled={scrollEnabled}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
          >
            {children}
          </ScrollView>

          {footer ? <View style={styles.footerWrap}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 24,
  },
  handle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 14,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    marginBottom: 16,
    gap: 12,
  },
  headerTextCol: {
    flex: 1,
  },
  title: {
    fontFamily: FONTS.bold,
    fontSize: 18,
    letterSpacing: -0.2,
  },
  subtitle: {
    fontFamily: FONTS.semiBold,
    fontSize: 10,
    letterSpacing: 1.0,
    textTransform: 'uppercase',
    marginTop: 2,
  },
  closeCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bodyFill: {
    flex: 1,
  },
  bodyShrink: {
    flexShrink: 1,
    flexGrow: 0,
  },
  bodyContent: {
    paddingBottom: 24,
  },
  footerWrap: {
    paddingTop: 10,
  },
});
