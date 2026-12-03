import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Image, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, type IconName } from '@/components/ui';

const FEATURES: { icon: IconName; text: string }[] = [
  { icon: 'map', text: 'Live family map, updated in the background' },
  { icon: 'notifications', text: 'Alerts when people arrive and leave places' },
  { icon: 'car', text: 'Knows who drove together, so no duplicate alerts' },
  { icon: 'alert-circle', text: 'SOS, check-ins, family chat & shared lists' },
];

export default function Welcome() {
  return (
    <View style={styles.bg}>
      <SafeAreaView style={styles.safe}>
        <View style={styles.hero}>
          <Image source={require('../../../assets/icon.png')} style={styles.logo} />
          <Text style={styles.title}>Family Hub</Text>
          <Text style={styles.tagline}>Stay close to the people who matter.</Text>
        </View>
        <View style={styles.features}>
          {FEATURES.map((f) => (
            <View key={f.text} style={styles.feature}>
              <Ionicons name={f.icon} size={22} color="#C7D2FE" />
              <Text style={styles.featureText}>{f.text}</Text>
            </View>
          ))}
        </View>
        <View style={{ gap: 12 }}>
          <Button title="Get started" onPress={() => router.push('/(auth)/sign-up')} style={{ backgroundColor: '#fff' }} variant="secondary" />
          <Button
            title="I already have an account"
            variant="ghost"
            color="#fff"
            onPress={() => router.push('/(auth)/sign-in')}
            style={{ backgroundColor: 'rgba(255,255,255,0.14)', borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.55)' }}
          />
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  bg: { flex: 1, backgroundColor: '#4F46E5' },
  safe: { flex: 1, padding: 24, justifyContent: 'space-between' },
  hero: { alignItems: 'center', marginTop: 40 },
  logo: { width: 108, height: 108, borderRadius: 26, marginBottom: 18 },
  title: { color: '#fff', fontSize: 34, fontWeight: '800', letterSpacing: -0.5 },
  tagline: { color: '#E0E7FF', fontSize: 16, textAlign: 'center', marginTop: 10, lineHeight: 23 },
  features: { gap: 16, paddingHorizontal: 8 },
  feature: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  featureText: { color: '#fff', fontSize: 16, flex: 1, fontWeight: '500' },
});
