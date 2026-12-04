import Constants from 'expo-constants'
import type { ReactNode } from 'react'
import { Platform, SafeAreaView, ScrollView, StyleSheet, type StyleProp, type ViewStyle } from 'react-native'
import { COLORS } from './theme.ts'

/**
 * Keeps the app clear of the notch and the status bar. At the bottom everything scrolls, so there the space is in the content.
 *
 * react-native-safe-area-context is the usual way, but its native code can't be built on Windows with its normal path limit
 * (docs/architecture.md). React Native's SafeAreaView does nothing on Android, and its StatusBar.currentHeight is sometimes 0 at the start.
 */
export function Page({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <SafeAreaView style={[styles.page, style]}>{children}</SafeAreaView>
}

/** What a screen shows. A new key starts at the top again. */
export function Scroll({ children }: { children: ReactNode }) {
  return <ScrollView contentContainerStyle={styles.content}>{children}</ScrollView>
}

/** The height of Android's three-button bar, the tallest there is. The app draws behind it. */
export const BOTTOM_SPACE = Platform.OS === 'android' ? 48 : 0

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: COLORS.page, paddingTop: Platform.OS === 'android' ? Constants.statusBarHeight : 0 },
  content: { padding: 16, paddingBottom: 16 + BOTTOM_SPACE, gap: 14 },
})
