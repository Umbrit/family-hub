import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, View } from 'react-native';
import { pickPhoto, preparePhoto, removePhoto, savePhoto, toBase64, usePhoto } from '@/lib/photos';
import { errorMessage } from '@/lib/supabase';
import { useColors } from '@/lib/theme';
import { ui } from '@/lib/ui';
import { useAuth } from '@/state/auth';
import { PhotoCropper, type CropPhoto } from './PhotoCropper';
import { Avatar } from './ui';

const sizeOf = (uri: string) => new Promise<{ width: number; height: number }>((ok, bad) => Image.getSize(uri, (width, height) => ok({ width, height }), bad));

/** Your own avatar with a camera button: choose, crop, change or remove your photo. */
export function ProfilePhoto({ name, color, size = 112 }: { name: string; color: string; size?: number }) {
  const c = useColors();
  const { session, refreshProfile } = useAuth();
  const id = session?.user.id ?? '';
  const has = !!usePhoto(id);
  const [busy, setBusy] = useState(false);
  const [crop, setCrop] = useState<(CropPhoto & { bytes: Uint8Array }) | null>(null);

  const choose = async () => {
    setBusy(true);
    try {
      const file = await pickPhoto();
      if (!file) return;
      const bytes = await preparePhoto(file);
      const uri = `data:image/jpeg;base64,${toBase64(bytes)}`;
      setCrop({ uri, bytes, ...(await sizeOf(uri)) });
    } catch (e) {
      ui.error('Couldn’t use that photo', errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const press = async () => {
    if (!has) return choose();
    const i = await ui.actions({
      title: 'Your photo',
      options: [
        { label: 'Choose a new photo', icon: 'image' },
        { label: 'Remove photo', icon: 'trash', destructive: true },
      ],
    });
    if (i === 0) return choose();
    if (i !== 1) return;
    try {
      await removePhoto(id);
      await refreshProfile();
      ui.toast('Photo removed');
    } catch (e) {
      ui.error('Couldn’t remove it', errorMessage(e));
    }
  };

  return (
    <>
      <Pressable onPress={press} disabled={busy} accessibilityRole="button" accessibilityLabel={has ? 'Change photo' : 'Add a photo'} style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}>
        <Avatar id={id} name={name} color={color} size={size} />
        {busy && !crop && (
          <View style={[StyleSheet.absoluteFill, styles.cover, { borderRadius: size / 2 }]}>
            <ActivityIndicator color="#fff" size="large" />
          </View>
        )}
        <View style={[styles.camera, { backgroundColor: c.primary, borderColor: c.bg }]}>
          <Ionicons name="camera" size={18} color="#fff" />
        </View>
      </Pressable>
      {crop && (
        <PhotoCropper
          photo={crop}
          busy={busy}
          onCancel={() => setCrop(null)}
          onDone={async (area) => {
            setBusy(true);
            try {
              await savePhoto(id, crop.bytes, area);
              setCrop(null);
              await refreshProfile();
              ui.toast('Looking good!');
            } catch (e) {
              ui.error('Couldn’t save your photo', errorMessage(e));
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  cover: { backgroundColor: 'rgba(10,12,24,0.5)', alignItems: 'center', justifyContent: 'center' },
  camera: { position: 'absolute', right: -2, bottom: -2, width: 38, height: 38, borderRadius: 19, borderWidth: 3, alignItems: 'center', justifyContent: 'center' },
});
