import React, { useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { getTranslation } from './translations';

const FALLBACK_COLORS = {
  ink: '#0F291E',
  muted: '#4B6357',
  blue: '#059669',
  green: '#059669',
  amber: '#D97706',
  soft: '#ECFDF5',
  card: '#FFFFFF',
  bg: '#F6F9F6',
  border: '#D1FAE5',
};

export default function NotificationsScreen({
  notes = [],
  user,
  onMarkRead,
  onBack,
  onOpenOfferCta,
  C: themeProp,
  lang = 'en',
}) {
  const C = themeProp || FALLBACK_COLORS;
  const t = (k, fb = '') => getTranslation(lang, k, fb);
  const [selectedId, setSelectedId] = useState(null);
  const [activeCategory, setActiveCategory] = useState('all');

  const isOfferItem = note => note?.announcementType === 'offer';

  const getNoteId = (note) => note?.id || note?._id;
  const isRead = note => {
    const uid = user?.id || user?._id;
    return uid ? (note?.readBy || []).includes(uid) : false;
  };

  const formatDate = value => {
    if (!value) return 'Date unavailable';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'Date unavailable';

    return date.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  };

  const selectedNote = notes.find(note => note.id === selectedId);
  const announcementNotes = notes.filter(note => !isOfferItem(note));
  const offerNotes = notes.filter(isOfferItem);
  const filteredNotes =
    activeCategory === 'announcements'
      ? announcementNotes
      : activeCategory === 'offers'
        ? offerNotes
        : notes;

  const openNote = note => {
    setSelectedId(getNoteId(note));
    if (!isRead(note) && onMarkRead) onMarkRead(note);
  };

  const handleOfferCta = note => {
    if (!isRead(note) && onMarkRead) onMarkRead(note);
    if (onOpenOfferCta) {
      onOpenOfferCta(note);
    } else {
      setSelectedId(note.id);
    }
  };

  const categories = [
    { key: 'all', label: t('allCategory', 'All'), count: notes.length },
    { key: 'announcements', label: t('announcementsCategory', 'Announcements'), count: announcementNotes.length },
    { key: 'offers', label: t('offersCategory', 'Offers'), count: offerNotes.length },
  ];

  const cell = (flex, extra = {}) => ({
    flex,
    minWidth: 0,
    paddingHorizontal: 5,
    paddingVertical: 11,
    justifyContent: 'center',
    ...extra,
  });

  const headerText = {
    color: C.ink,
    fontSize: 10,
    fontWeight: '800',
    flexWrap: 'wrap',
  };

  const bodyText = {
    color: C.ink,
    fontSize: 11,
    lineHeight: 16,
    flexWrap: 'wrap',
  };

  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <TouchableOpacity
        onPress={selectedNote ? () => setSelectedId(null) : onBack}
        style={{ marginBottom: 14 }}
      >
        <Text style={{ color: C.blue, fontSize: 13, fontWeight: '700' }}>
          {selectedNote ? t('allAnnouncements', '← All announcements') : t('backToApp', '← Back to app')}
        </Text>
      </TouchableOpacity>

      <Text style={{ color: C.ink, fontSize: 23, fontWeight: '800' }}>
        {selectedNote ? t('announcementDetails', 'Announcement Details') : t('announcements', 'Notifications')}
      </Text>

      <Text style={{ color: C.muted, fontSize: 12, marginTop: 5, marginBottom: 14 }}>
        {selectedNote
          ? t('completeAnnouncementInfo', 'Complete announcement information')
          : t('announcementsAndStatus', 'Announcements and read status')}
      </Text>

      {!selectedNote && (
        <View style={{
          flexDirection: 'row',
          gap: 8,
          marginBottom: 14,
          flexWrap: 'wrap',
        }}>
          {categories.map(cat => {
            const active = activeCategory === cat.key;
            return (
              <TouchableOpacity
                key={cat.key}
                onPress={() => setActiveCategory(cat.key)}
                style={{
                  paddingVertical: 7,
                  paddingHorizontal: 13,
                  borderRadius: 999,
                  backgroundColor: active ? C.blue : C.card,
                  borderWidth: 1,
                  borderColor: active ? C.blue : C.border,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                <Text style={{
                  color: active ? '#FFFFFF' : C.ink,
                  fontSize: 12,
                  fontWeight: '700',
                }}>
                  {cat.label}
                </Text>
                <View style={{
                  backgroundColor: active ? 'rgba(255,255,255,0.22)' : C.soft,
                  paddingHorizontal: 6,
                  paddingVertical: 1,
                  borderRadius: 999,
                }}>
                  <Text style={{
                    color: active ? '#FFFFFF' : C.muted,
                    fontSize: 10,
                    fontWeight: '800',
                  }}>
                    {cat.count}
                  </Text>
                </View>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {selectedNote ? (
        <View
          style={{
            backgroundColor: C.card,
            borderWidth: 1,
            borderColor: C.border,
            borderRadius: 12,
            padding: 16,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <Text style={{
              color: isRead(selectedNote) ? C.green : C.amber,
              fontSize: 12,
              fontWeight: '800',
            }}>
              {isRead(selectedNote) ? t('readStatus', 'READ') : t('unreadStatus', 'UNREAD')}
            </Text>
            {isOfferItem(selectedNote) && (
              <View style={{
                backgroundColor: C.soft,
                borderWidth: 1,
                borderColor: C.amber,
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 999,
              }}>
                <Text style={{ color: C.amber, fontSize: 10, fontWeight: '800' }}>
                  {selectedNote.offerBadge || t('offerBadgeDefault', 'PREMIUM OFFER')}
                </Text>
              </View>
            )}
          </View>

          <Text style={{ color: C.muted, fontSize: 12, marginTop: 8 }}>
            {t('posted', 'Posted')}: {formatDate(selectedNote.createdAt)}
          </Text>

          {isOfferItem(selectedNote) && !!selectedNote.courseName && (
            <Text style={{ color: C.blue, fontSize: 12, fontWeight: '700', marginTop: 8 }}>
              {selectedNote.courseName}
            </Text>
          )}

          <Text style={{
            color: C.ink,
            fontSize: 20,
            fontWeight: '800',
            lineHeight: 28,
            marginTop: 12,
          }}>
            {isOfferItem(selectedNote)
              ? (selectedNote.offerTitle || selectedNote.title)
              : selectedNote.title}
          </Text>

          {isOfferItem(selectedNote) && (selectedNote.offerPrice || selectedNote.originalPrice || selectedNote.discount) && (
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 10 }}>
              {!!selectedNote.offerPrice && (
                <Text style={{ color: C.ink, fontSize: 20, fontWeight: '800' }}>
                  {`₹${selectedNote.offerPrice}`}
                </Text>
              )}
              {!!selectedNote.originalPrice && (
                <Text style={{ color: C.muted, fontSize: 14, textDecorationLine: 'line-through' }}>
                  {`₹${selectedNote.originalPrice}`}
                </Text>
              )}
              {!!selectedNote.discount && (
                <View style={{ backgroundColor: C.soft, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 }}>
                  <Text style={{ color: C.green, fontSize: 11, fontWeight: '800' }}>
                    {selectedNote.discount}
                  </Text>
                </View>
              )}
            </View>
          )}

          <View style={{ height: 1, backgroundColor: C.line, marginVertical: 14 }} />

          <Text style={{ color: C.ink, fontSize: 15, lineHeight: 24 }}>
            {isOfferItem(selectedNote)
              ? (selectedNote.offerDescription || selectedNote.message)
              : selectedNote.message}
          </Text>

          {isOfferItem(selectedNote) && !!selectedNote.validUntil && (
            <Text style={{ color: C.muted, fontSize: 12, marginTop: 14 }}>
              {t('validUntil', 'Valid until')}: {formatDate(selectedNote.validUntil)}
            </Text>
          )}

          {isOfferItem(selectedNote) && onOpenOfferCta && (
            <TouchableOpacity
              onPress={() => handleOfferCta(selectedNote)}
              style={{
                marginTop: 16,
                backgroundColor: C.blue,
                borderRadius: 10,
                paddingVertical: 12,
                paddingHorizontal: 16,
                alignItems: 'center',
              }}
            >
              <Text style={{ color: '#FFFFFF', fontSize: 14, fontWeight: '800' }}>
                {selectedNote.ctaText || t('subscribeNow', 'Subscribe Now')}
              </Text>
            </TouchableOpacity>
          )}
        </View>
      ) : filteredNotes.length === 0 ? (
        <View style={{
          backgroundColor: C.card,
          borderWidth: 1,
          borderColor: C.border,
          borderRadius: 12,
          padding: 20,
        }}>
          <Text style={{ color: C.ink, fontWeight: '700' }}>
            {activeCategory === 'offers'
              ? t('noOffersYet', 'No active offers right now')
              : t('noAnnouncementsYet', 'No announcements yet')}
          </Text>
        </View>
      ) : activeCategory === 'offers' ? (
        <View style={{ gap: 12 }}>
          {filteredNotes.map(offer => {
            const read = isRead(offer);
            const title = offer.offerTitle || offer.title;
            const description = offer.offerDescription || offer.message;

            return (
              <View
                key={offer.id}
                style={{
                  backgroundColor: C.card,
                  borderWidth: 1,
                  borderColor: C.border,
                  borderRadius: 12,
                  padding: 15,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <View style={{
                    backgroundColor: C.soft,
                    borderWidth: 1,
                    borderColor: C.amber,
                    paddingHorizontal: 8,
                    paddingVertical: 3,
                    borderRadius: 999,
                  }}>
                    <Text style={{ color: C.amber, fontSize: 10, fontWeight: '800' }}>
                      {offer.offerBadge || t('offerBadgeDefault', 'PREMIUM OFFER')}
                    </Text>
                  </View>

                  <Text style={{
                    color: read ? C.green : C.amber,
                    fontSize: 10,
                    fontWeight: '800',
                  }}>
                    {read ? t('readStatus', 'READ') : t('unreadStatus', 'UNREAD')}
                  </Text>
                </View>

                {!!offer.courseName && (
                  <Text style={{ color: C.blue, fontSize: 11, fontWeight: '700', marginTop: 10 }}>
                    {offer.courseName}
                  </Text>
                )}

                <Text style={{
                  color: C.ink,
                  fontSize: 16,
                  fontWeight: '800',
                  lineHeight: 22,
                  marginTop: offer.courseName ? 4 : 10,
                }}>
                  {title}
                </Text>

                {!!description && (
                  <Text
                    numberOfLines={3}
                    style={{
                      color: C.muted,
                      fontSize: 13,
                      lineHeight: 19,
                      marginTop: 6,
                    }}
                  >
                    {description}
                  </Text>
                )}

                {(offer.offerPrice || offer.originalPrice || offer.discount) && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                    {!!offer.offerPrice && (
                      <Text style={{ color: C.ink, fontSize: 17, fontWeight: '800' }}>
                        {`₹${offer.offerPrice}`}
                      </Text>
                    )}
                    {!!offer.originalPrice && (
                      <Text style={{ color: C.muted, fontSize: 12, textDecorationLine: 'line-through' }}>
                        {`₹${offer.originalPrice}`}
                      </Text>
                    )}
                    {!!offer.discount && (
                      <View style={{ backgroundColor: C.soft, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 }}>
                        <Text style={{ color: C.green, fontSize: 10, fontWeight: '800' }}>
                          {offer.discount}
                        </Text>
                      </View>
                    )}
                  </View>
                )}

                <Text style={{ color: C.muted, fontSize: 11, marginTop: 8 }}>
                  {offer.validUntil
                    ? `${t('validUntil', 'Valid until')}: ${formatDate(offer.validUntil)}`
                    : `${t('posted', 'Posted')}: ${formatDate(offer.createdAt)}`}
                </Text>

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 }}>
                  <TouchableOpacity
                    onPress={() => handleOfferCta(offer)}
                    style={{
                      flex: 1,
                      backgroundColor: C.blue,
                      borderRadius: 8,
                      paddingVertical: 9,
                      paddingHorizontal: 12,
                      alignItems: 'center',
                    }}
                  >
                    <Text style={{ color: '#FFFFFF', fontSize: 12, fontWeight: '800' }}>
                      {offer.ctaText || t('subscribeNow', 'Subscribe Now')}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    onPress={() => openNote(offer)}
                    style={{
                      backgroundColor: C.soft,
                      borderWidth: 1,
                      borderColor: C.border,
                      borderRadius: 8,
                      paddingVertical: 9,
                      paddingHorizontal: 14,
                      alignItems: 'center',
                    }}
                  >
                    <Text style={{ color: C.ink, fontSize: 12, fontWeight: '700' }}>
                      {t('viewAction', 'View')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })}
        </View>
      ) : (
        <View style={{
          width: '100%',
          borderWidth: 1,
          borderColor: C.border,
          borderRadius: 10,
          overflow: 'hidden',
          backgroundColor: C.card,
        }}>
          {/* Responsive table header */}
          <View style={{
            flexDirection: 'row',
            backgroundColor: C.soft,
            borderBottomWidth: 1,
            borderBottomColor: C.border,
          }}>
            <View style={cell(2.5, { borderRightWidth: 1, borderRightColor: C.border })}>
              <Text style={headerText}>{t('announcementCol', 'ANNOUNCEMENT')}</Text>
            </View>
            <View style={cell(1.4, { borderRightWidth: 1, borderRightColor: C.border })}>
              <Text style={headerText}>{t('dateCol', 'DATE')}</Text>
            </View>
            <View style={cell(1.2, { borderRightWidth: 1, borderRightColor: C.border })}>
              <Text style={headerText}>{t('statusCol', 'STATUS')}</Text>
            </View>
            <View style={cell(1.25, { minWidth: 56 })}>
              <Text style={headerText}>{t('actionCol', 'ACTION')}</Text>
            </View>
          </View>

          {/* Responsive table rows */}
          {filteredNotes.map((note, index) => {
            const read = isRead(note);
            const offerItem = isOfferItem(note);

            return (
              <View
                key={getNoteId(note) || String(index)}
                style={{
                  flexDirection: 'row',
                  backgroundColor: index % 2 === 0 ? C.card : C.bg,
                  borderBottomWidth: index === filteredNotes.length - 1 ? 0 : 1,
                  borderBottomColor: C.border,
                }}
              >
                <TouchableOpacity
                  onPress={() => openNote(note)}
                  style={cell(2.5, { borderRightWidth: 1, borderRightColor: C.border })}
                >
                  <Text style={{
                    ...bodyText,
                    fontWeight: read ? '500' : '800',
                  }}>
                    {offerItem ? (note.offerTitle || note.title) : note.title}
                  </Text>
                  {offerItem && (
                    <Text style={{ color: C.amber, fontSize: 9, fontWeight: '800', marginTop: 2 }}>
                      {note.offerBadge || t('offerTag', 'OFFER')}
                    </Text>
                  )}
                </TouchableOpacity>

                <View style={cell(1.4, { borderRightWidth: 1, borderRightColor: C.border })}>
                  <Text style={{ color: C.muted, fontSize: 10, lineHeight: 14 }}>
                    {formatDate(note.createdAt)}
                  </Text>
                </View>

                <View style={cell(1.2, { borderRightWidth: 1, borderRightColor: C.border })}>
                  <Text style={{
                    color: read ? C.green : C.amber,
                    fontSize: 9,
                    fontWeight: '800',
                  }}>
                    {read ? t('readStatus', 'READ') : t('unreadStatus', 'UNREAD')}
                  </Text>
                </View>

                <View style={cell(1.25, { minWidth: 56 })}>
                  <TouchableOpacity
                    onPress={() => openNote(note)}
                    style={{
                      backgroundColor: C.soft,
                      borderRadius: 5,
                      paddingVertical: 6,
                      paddingHorizontal: 4,
                      alignItems: 'center',
                    }}
                  >
                    <Text style={{ color: C.blue, fontSize: 10, fontWeight: '700' }}>
                      {t('viewAction', 'View')}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}
