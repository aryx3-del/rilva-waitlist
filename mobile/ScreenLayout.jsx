import React from 'react';
import { KeyboardAvoidingView, Modal, ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

export function useScreenLayout() {
  const { width, fontScale } = useWindowDimensions();
  const { left, right } = useSafeAreaInsets();
  const available = width - left - right;
  return {
    compact: available <= 360 || fontScale >= 1.35,
    wrapDock: available < 520 && fontScale >= 1.6,
    gutter: available <= 360 ? 12 : available < 600 ? 18 : 24,
  };
}

function SheetContent({ contentStyle, children }) {
  const { gutter } = useScreenLayout();
  return <SafeAreaView style={styles.canvas}>
    <KeyboardAvoidingView style={styles.flex} behavior="padding">
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
        contentContainerStyle={[styles.content, contentStyle, { paddingHorizontal: gutter }]}>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

export function ScreenSheet({ visible = true, onRequestClose, contentStyle, children }) {
  return <Modal visible={visible} animationType="slide" statusBarTranslucent navigationBarTranslucent onRequestClose={onRequestClose}>
    <SafeAreaProvider>
      <SheetContent contentStyle={contentStyle}>{children}</SheetContent>
    </SafeAreaProvider>
  </Modal>;
}

const styles = StyleSheet.create({
  canvas: { flex: 1, backgroundColor: '#fbf7f2' },
  flex: { flex: 1 },
  content: { width: '100%', maxWidth: 640, alignSelf: 'center', paddingBottom: 24 },
});
