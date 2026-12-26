// Native capture stays inside the signed app. Callbacks retain samples only;
// the Rust worker drains them synchronously and owns the lifetime of the session.
#include <unistd.h>
#include <pthread.h>
#include <pthread/qos.h>
#import <AppKit/AppKit.h>
#import <AVFoundation/AVFoundation.h>
#import <ScreenCaptureKit/ScreenCaptureKit.h>
#import <AudioToolbox/AudioToolbox.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>
#include <IOKit/IOKitLib.h>
#include <IOKit/IOCFPlugIn.h>
#include <IOKit/usb/IOUSBLib.h>

#include <mach/mach.h>
#include <mach/mach_time.h>
#include <mach/thread_policy.h>

// A sleeping thread in a process macOS considers in the background wakes up to
// 170 ms late, even at the highest QoS. A time-constraint thread wakes within a
// millisecond. Its own work per frame is small (composing runs on other threads),
// and the kernel demotes it rather than let it starve the system if that changes.
void mvc_prioritize(void) {
    pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
    mach_timebase_info_data_t base;
    if (mach_timebase_info(&base) != KERN_SUCCESS || base.numer == 0) return;
    double ms = 1e6 * base.denom / base.numer;
    thread_time_constraint_policy_data_t policy = {
        .period = (uint32_t)(33.3 * ms), .computation = (uint32_t)(10 * ms),
        .constraint = (uint32_t)(33.3 * ms), .preemptible = TRUE };
    thread_policy_set(pthread_mach_thread_np(pthread_self()), THREAD_TIME_CONSTRAINT_POLICY,
        (thread_policy_t)&policy, THREAD_TIME_CONSTRAINT_POLICY_COUNT);
}

// Held from the countdown to the end of a take: no App Nap, no timer coalescing,
// and neither the system nor the display sleeps while recording.
static id<NSObject> recording_activity;
void mvc_awake(bool on) {
    @autoreleasepool {
        NSProcessInfo *process = [NSProcessInfo processInfo];
        if (on && !recording_activity) {
            recording_activity = [process beginActivityWithOptions:NSActivityUserInitiated | NSActivityLatencyCritical | NSActivityIdleDisplaySleepDisabled
                                                            reason:@"Recording"];
        } else if (!on && recording_activity) {
            [process endActivity:recording_activity];
            recording_activity = nil;
        }
    }
}

int mvc_level(void) {
    if (@available(macOS 13.0, *)) return 3;
    if (@available(macOS 12.3, *)) return 2;
    return 1;
}

// Bytes this process holds now, counted the way Activity Monitor does.
uint64_t mvc_memory(void) {
    task_vm_info_data_t info;
    mach_msg_type_number_t count = TASK_VM_INFO_COUNT;
    if (task_info(mach_task_self(), TASK_VM_INFO, (task_info_t)&info, &count) != KERN_SUCCESS) return 0;
    return info.phys_footprint;
}

// ---- Quitting ----------------------------------------------------------------------------
// Command-Q, Quit in the Dock and logging out end an app without closing its window first, which
// skipped every question about a running recording or export. They now ask to close the window.
static bool (*quit_asked)(void);
static NSUInteger quit_reply(id self, SEL command, NSApplication *app) {
    return quit_asked && quit_asked() ? NSTerminateCancel : NSTerminateNow;
}
bool mvc_guard_quit(bool (*asked)(void)) {
    id<NSApplicationDelegate> delegate = NSApp.delegate;
    if (!delegate) return false;
    quit_asked = asked;
    class_replaceMethod(object_getClass(delegate), @selector(applicationShouldTerminate:), (IMP)quit_reply, "Q@:@");
    // The system looks up what a delegate can do when it is set.
    NSApp.delegate = nil;
    NSApp.delegate = delegate;
    return true;
}

// ---- A picture of our own window ---------------------------------------------------------
// The web view draws itself, so this needs no Screen Recording permission. Main thread only.
void mvc_snapshot(void *view, void *context, void (*done)(void *, const uint8_t *, size_t)) {
    WKWebView *web = (__bridge WKWebView *)view;
    WKSnapshotConfiguration *config = [WKSnapshotConfiguration new];
    config.snapshotWidth = @(MIN(1600.0, MAX(1.0, web.bounds.size.width)));
    [web takeSnapshotWithConfiguration:config completionHandler:^(NSImage *image, NSError *error) {
        NSData *tiff = image.TIFFRepresentation;
        NSBitmapImageRep *rep = tiff ? [NSBitmapImageRep imageRepWithData:tiff] : nil;
        NSData *jpeg = [rep representationUsingType:NSBitmapImageFileTypeJPEG properties:@{NSImageCompressionFactor: @0.8}];
        done(context, jpeg.bytes, jpeg.length);
    }];
}

typedef void (*Found)(void *, const char *, const char *, bool, bool);
void mvc_devices(int kind, void *context, Found found) {
    @autoreleasepool {
        if (kind == 2) {
            AudioObjectPropertyAddress addr = {kAudioHardwarePropertyDefaultOutputDevice, kAudioObjectPropertyScopeGlobal, 0};
            AudioDeviceID current = 0;
            UInt32 size = sizeof(current);
            AudioObjectGetPropertyData(kAudioObjectSystemObject, &addr, 0, NULL, &size, &current);
            addr.mSelector = kAudioHardwarePropertyDevices;
            if (AudioObjectGetPropertyDataSize(kAudioObjectSystemObject, &addr, 0, NULL, &size)) return;
            NSMutableData *ids = [NSMutableData dataWithLength:size];
            if (AudioObjectGetPropertyData(kAudioObjectSystemObject,&addr,0,NULL,&size,ids.mutableBytes)) return;
            for (UInt32 i=0; i<size/sizeof(AudioDeviceID); i++) {
                AudioDeviceID device = ((AudioDeviceID *)ids.mutableBytes)[i];
                AudioObjectPropertyAddress streams = {kAudioDevicePropertyStreams, kAudioDevicePropertyScopeOutput, 0};
                UInt32 count = 0;
                if (AudioObjectGetPropertyDataSize(device,&streams,0,NULL,&count) || !count) continue;
                AudioObjectPropertyAddress identity = {kAudioDevicePropertyDeviceUID,kAudioObjectPropertyScopeGlobal,0};
                CFStringRef uid = NULL, name = NULL;
                UInt32 bytes = sizeof(uid);
                if (AudioObjectGetPropertyData(device,&identity,0,NULL,&bytes,&uid)) continue;
                identity.mSelector = kAudioObjectPropertyName;
                AudioObjectGetPropertyData(device,&identity,0,NULL,&bytes,&name);
                UInt32 transport = 0;
                bytes = sizeof(transport);
                identity.mSelector = kAudioDevicePropertyTransportType;
                AudioObjectGetPropertyData(device,&identity,0,NULL,&bytes,&transport);
                BOOL wireless = transport == kAudioDeviceTransportTypeBluetooth || transport == kAudioDeviceTransportTypeBluetoothLE || transport == kAudioDeviceTransportTypeAirPlay;
                NSString *key = CFBridgingRelease(uid), *label = CFBridgingRelease(name);
                if (key && label) found(context,key.UTF8String,label.UTF8String,current == device,wireless);
            }
            return;
        }
        NSArray *types;
        if (@available(macOS 14.0,*)) {
            types = kind ? @[AVCaptureDeviceTypeMicrophone, AVCaptureDeviceTypeExternal] :
                @[AVCaptureDeviceTypeBuiltInWideAngleCamera, AVCaptureDeviceTypeExternal];
        } else {
            types = kind ? @[AVCaptureDeviceTypeBuiltInMicrophone, AVCaptureDeviceTypeExternalUnknown] :
                @[AVCaptureDeviceTypeBuiltInWideAngleCamera, AVCaptureDeviceTypeExternalUnknown];
        }
        AVCaptureDeviceDiscoverySession *discovery = [AVCaptureDeviceDiscoverySession
            discoverySessionWithDeviceTypes:types mediaType:kind ? AVMediaTypeAudio : AVMediaTypeVideo
            position:AVCaptureDevicePositionUnspecified];
        for (AVCaptureDevice *device in discovery.devices) {
            found(context, device.uniqueID.UTF8String, device.localizedName.UTF8String, false, false);
        }
    }
}

@interface MVCInput : NSObject <AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureAudioDataOutputSampleBufferDelegate>
@property(nonatomic,strong) AVCaptureSession *camera;
@property(nonatomic,strong) id stream;
@property(nonatomic,strong) NSMutableArray *pending;
@property(atomic) BOOL failed;
@end
@implementation MVCInput
- (instancetype)init {
    self = [super init];
    if (self) _pending = [NSMutableArray array];
    return self;
}
- (void)enqueue:(CMSampleBufferRef)sample {
    if (!CMSampleBufferDataIsReady(sample)) return;
    @synchronized(self) {
        NSUInteger limit = CMSampleBufferGetImageBuffer(sample) ? 3 : 12;
        if (_pending.count >= limit) [_pending removeObjectAtIndex:0];
        [_pending addObject:(__bridge id)sample];
    }
}
- (void)captureOutput:(AVCaptureOutput *)output didOutputSampleBuffer:(CMSampleBufferRef)sample fromConnection:(AVCaptureConnection *)connection {
    [self enqueue:sample];
}
@end

API_AVAILABLE(macos(12.3))
@interface MVCShare : MVCInput <SCStreamOutput, SCStreamDelegate>
@end
@implementation MVCShare
- (void)stream:(SCStream *)stream didStopWithError:(NSError *)error { self.failed = YES; }
- (void)stream:(SCStream *)stream didOutputSampleBuffer:(CMSampleBufferRef)sample ofType:(SCStreamOutputType)type {
    [self enqueue:sample];
}
@end

static SCShareableContent *content(BOOL everything) API_AVAILABLE(macos(12.3)) {
    __block SCShareableContent *list = nil;
    dispatch_semaphore_t ready = dispatch_semaphore_create(0);
    [SCShareableContent getShareableContentExcludingDesktopWindows:YES onScreenWindowsOnly:!everything
        completionHandler:^(SCShareableContent *result,NSError *error) {
        list = result;
        dispatch_semaphore_signal(ready);
    }];
    if (dispatch_semaphore_wait(ready,dispatch_time(DISPATCH_TIME_NOW,15*NSEC_PER_SEC))) return nil;
    return list;
}

// Called off the main thread. Only the picker itself is presented on the main queue.
int64_t mvc_pick(void) {
    @autoreleasepool {
        if (@available(macOS 12.3,*)) {
            SCShareableContent *list = content(NO);
            if (!list) return INT64_MIN;
            __block int64_t selection = 0;
            dispatch_sync(dispatch_get_main_queue(), ^{
                NSAlert *alert = [NSAlert new];
                alert.messageText = @"Choose what to share";
                NSPopUpButton *menu = [[NSPopUpButton alloc] initWithFrame:NSMakeRect(0,0,360,28) pullsDown:NO];
                for (SCDisplay *d in list.displays) {
                    [menu addItemWithTitle:[NSString stringWithFormat:@"Display %ld · %ld × %ld",(long)menu.numberOfItems+1,(long)d.width,(long)d.height]];
                    menu.lastItem.representedObject = @((int64_t)d.displayID);
                }
                for (SCWindow *w in list.windows) {
                    if (!w.title.length || w.owningApplication.processID == getpid() || w.windowLayer != 0) continue;
                    NSMenuItem *item = [[NSMenuItem alloc] initWithTitle:[NSString stringWithFormat:@"%@ — %@",w.owningApplication.applicationName,w.title] action:nil keyEquivalent:@""];
                    item.representedObject = @(-(int64_t)w.windowID);
                    [menu.menu addItem:item];
                }
                if (!menu.numberOfItems) return;
                [menu selectItemAtIndex:0];
                alert.accessoryView = menu;
                [alert addButtonWithTitle:@"Share"];
                [alert addButtonWithTitle:@"Cancel"];
                if ([alert runModal] == NSAlertFirstButtonReturn) selection = [menu.selectedItem.representedObject longLongValue];
            });
            return selection;
        }
        return INT64_MIN;
    }
}

// Screens and windows are measured in points, and a Retina display has two or more pixels to each.
// Everything up to 4K is captured pixel for pixel. Beyond that only the points are certain.
static void size(SCStreamConfiguration *config, CGSize points, CGFloat scale) API_AVAILABLE(macos(12.3)) {
    CGFloat longest = MAX(1, MAX(points.width, points.height));
    scale = MAX(1, MIN(scale, 3840 / longest));
    config.width = MAX(2, ((size_t)(points.width * scale)) & ~(size_t)1);
    config.height = MAX(2, ((size_t)(points.height * scale)) & ~(size_t)1);
}
static CGFloat density(CGDirectDisplayID display) {
    CGDisplayModeRef mode = CGDisplayCopyDisplayMode(display);
    if (!mode) return 1;
    CGFloat scale = (CGFloat)CGDisplayModeGetPixelWidth(mode) / MAX(1, CGDisplayModeGetWidth(mode));
    CGDisplayModeRelease(mode);
    return scale;
}
// The sharpest of the displays a window lies on.
static CGFloat densest(CGRect frame) {
    CGDirectDisplayID displays[8];
    uint32_t count = 0;
    CGFloat scale = 1;
    if (CGGetDisplaysWithRect(frame, 8, displays, &count) == kCGErrorSuccess)
        for (uint32_t i = 0; i < count; i++) scale = MAX(scale, density(displays[i]));
    return scale;
}

static MVCInput *share(int64_t idNumber, int fps, bool cursor, bool shield) API_AVAILABLE(macos(12.3)) {
    SCShareableContent *list = content(idNumber < 0);
    if (!list) return nil;
    BOOL audio = idNumber == 0;
    SCContentFilter *filter = nil;
    SCStreamConfiguration *config = [SCStreamConfiguration new];
    config.showsCursor = cursor;
    config.minimumFrameInterval = CMTimeMake(1, audio ? 1 : MAX(1,fps));
    config.pixelFormat = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange;
    for (SCDisplay *display in list.displays) {
        if (!audio && idNumber != display.displayID) continue;
        NSMutableArray *excluded = [NSMutableArray array];
        for (SCRunningApplication *app in list.applications)
            if (shield && app.processID == getpid()) [excluded addObject:app];
        filter = [[SCContentFilter alloc] initWithDisplay:display excludingApplications:excluded exceptingWindows:@[]];
        if (audio) config.width = config.height = 2;
        else size(config, CGSizeMake(display.width, display.height), density(display.displayID));
        break;
    }
    for (SCWindow *window in list.windows) {
        if (idNumber != -(int64_t)window.windowID || window.owningApplication.processID == getpid()) continue;
        filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:window];
        size(config, window.frame.size, densest(window.frame));
        break;
    }
    if (!filter) return nil;
    SCStreamOutputType type = SCStreamOutputTypeScreen;
    if (audio) {
        if (@available(macOS 13.0,*)) {
            config.capturesAudio = YES;
            config.excludesCurrentProcessAudio = YES;
            config.sampleRate = 48000;
            config.channelCount = 2;
            type = SCStreamOutputTypeAudio;
        } else return nil;
    }
    MVCShare *input = [MVCShare new];
    SCStream *stream = [[SCStream alloc] initWithFilter:filter configuration:config delegate:input];
    if (![stream addStreamOutput:input type:type sampleHandlerQueue:dispatch_queue_create("mvc.share",NULL) error:nil]) return nil;
    input.stream = stream;
    [stream startCaptureWithCompletionHandler:^(NSError *error){ if (error) input.failed = YES; }];
    return input;
}


// ---- Sharing chosen windows --------------------------------------------------------------
typedef void (*MVCWindowFound)(void *, int64_t, const char *, const char *, bool, const uint8_t *, size_t, const uint8_t *, size_t);

static NSData *encoded(CGImageRef image, NSBitmapImageFileType type, NSDictionary *properties) {
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:image];
    return [rep representationUsingType:type properties:properties];
}

// What the window shows now, small. Only macOS 14 can take one picture of a window; on
// older systems the list shows the app's icon instead.
static NSData *thumbnail(SCWindow *window) API_AVAILABLE(macos(14.0)) {
    SCContentFilter *filter = [[SCContentFilter alloc] initWithDesktopIndependentWindow:window];
    SCStreamConfiguration *config = [SCStreamConfiguration new];
    CGFloat scale = MIN(1.0, 320.0 / MAX(1.0, window.frame.size.width));
    config.width = MAX(2, (size_t)(window.frame.size.width * scale));
    config.height = MAX(2, (size_t)(window.frame.size.height * scale));
    config.showsCursor = NO;
    __block NSData *jpeg = nil;
    dispatch_semaphore_t done = dispatch_semaphore_create(0);
    [SCScreenshotManager captureImageWithFilter:filter configuration:config completionHandler:^(CGImageRef image, NSError *error) {
        if (image) jpeg = encoded(image, NSBitmapImageFileTypeJPEG, @{NSImageCompressionFactor:@0.7});
        dispatch_semaphore_signal(done);
    }];
    // A window that will not draw must not hold up the whole list.
    if (dispatch_semaphore_wait(done, dispatch_time(DISPATCH_TIME_NOW, 1 * NSEC_PER_SEC))) return nil;
    return jpeg;
}

static NSData *icon(pid_t process) {
    NSImage *image = [NSRunningApplication runningApplicationWithProcessIdentifier:process].icon;
    if (!image) return nil;
    NSRect box = NSMakeRect(0, 0, 64, 64);
    CGImageRef picture = [image CGImageForProposedRect:&box context:nil hints:nil];
    return picture ? encoded(picture, NSBitmapImageFileTypePNG, @{}) : nil;
}

// The windows a person could share, each reported once. `only` names one window, or is 0 for
// all of them; `pictures` asks for a thumbnail or, failing that, the icon. Minimized windows
// are listed too and hold their last picture while shared.
void mvc_windows(void *context, MVCWindowFound found, bool pictures, int64_t only) {
    @autoreleasepool {
        if (@available(macOS 12.3, *)) {
            SCShareableContent *list = content(YES);
            if (!list) return;
            for (SCWindow *window in list.windows) {
                if (window.windowLayer != 0 || !window.title.length || !window.owningApplication) continue;
                if (window.owningApplication.processID == getpid()) continue;
                if (window.frame.size.width < 80 || window.frame.size.height < 60) continue;
                if (only && only != (int64_t)window.windowID) continue;
                BOOL minimized = !window.onScreen;
                NSData *jpeg = nil, *png = nil;
                if (pictures) {
                    if (!minimized) {
                        if (@available(macOS 14.0, *)) jpeg = thumbnail(window);
                    }
                    if (!jpeg) png = icon(window.owningApplication.processID);
                }
                found(context, (int64_t)window.windowID, window.title.UTF8String,
                    (window.owningApplication.applicationName ?: @"").UTF8String, minimized,
                    jpeg.bytes, jpeg.length, png.bytes, png.length);
            }
        }
    }
}

// The window in front, by the number the list gave it, and whether it is ours. This reads the
// system's own front-to-back order, so it needs no permission and no waiting.
int64_t mvc_front(bool *ours) {
    @autoreleasepool {
        NSRunningApplication *front = NSWorkspace.sharedWorkspace.frontmostApplication;
        *ours = front && front.processIdentifier == getpid();
        if (!front || *ours) return 0;
        NSArray *windows = CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));
        for (NSDictionary *window in windows) {
            if ([window[(id)kCGWindowLayer] intValue] != 0) continue;
            if ([window[(id)kCGWindowOwnerPID] intValue] == front.processIdentifier) return [window[(id)kCGWindowNumber] longLongValue];
        }
        return 0;
    }
}

// The presets run at 30. A faster camera is asked for a format of the same size that keeps up.
// The device stays locked until the session runs, which would otherwise put its own format back.
static BOOL hasten(AVCaptureDevice *device, int fps) {
    if (fps <= 30 || ![device lockForConfiguration:nil]) return NO;
    CMVideoDimensions wanted = CMVideoFormatDescriptionGetDimensions(device.activeFormat.formatDescription);
    AVCaptureDeviceFormat *best = nil;
    AVFrameRateRange *rate = nil;
    for (AVCaptureDeviceFormat *format in device.formats) {
        CMVideoDimensions has = CMVideoFormatDescriptionGetDimensions(format.formatDescription);
        if (has.width != wanted.width || has.height != wanted.height) continue;
        for (AVFrameRateRange *range in format.videoSupportedFrameRateRanges)
            if (range.maxFrameRate > (rate ? rate.maxFrameRate : 31) && (!rate || rate.maxFrameRate < fps - 1)) { best = format; rate = range; }
    }
    if (!best) { [device unlockForConfiguration]; return NO; }
    device.activeFormat = best;
    // The range's own durations are exact. One worked out from a rounded rate is refused with an exception.
    CMTime step = CMTimeMake(1, fps);
    if (CMTIME_COMPARE_INLINE(step, <, rate.minFrameDuration)) step = rate.minFrameDuration;
    if (CMTIME_COMPARE_INLINE(step, >, rate.maxFrameDuration)) step = rate.maxFrameDuration;
    device.activeVideoMinFrameDuration = step;
    device.activeVideoMaxFrameDuration = step;
    return YES;
}

// ---- A USB camera's own knobs -------------------------------------------------------------
// AVFoundation has no exposure, white balance or focus values on a Mac, so the camera is asked over
// USB in the language every webcam speaks (USB Video Class 1.5, chapter 4). It keeps sending its
// pictures meanwhile. Cameras that are not on USB, such as a built-in one, simply have no knobs.
typedef struct {
    IOUSBInterfaceInterface220 **link;
    uint8_t number, lens, colour;       // the interface, and the units that hold the knobs
    uint32_t lensHas, colourHas;        // one bit for each knob the camera says it has
} Dials;
// The same order as Knob in controls.rs.
static const struct { BOOL lens; uint8_t selector, bytes, bit; } knobs[] = {
    {YES, 0x02, 1, 1}, {YES, 0x03, 1, 2}, {YES, 0x04, 4, 3}, {NO, 0x0B, 1, 12}, {NO, 0x0A, 2, 6}, {YES, 0x08, 1, 17}, {YES, 0x06, 2, 5},
};

static void *plugged(io_service_t service, CFUUIDRef type, CFUUIDRef wanted) {
    IOCFPlugInInterface **plugin = NULL;
    SInt32 score = 0;
    void *found = NULL;
    if (IOCreatePlugInInterfaceForService(service, type, kIOCFPlugInInterfaceID, &plugin, &score) != kIOReturnSuccess || !plugin) return NULL;
    (*plugin)->QueryInterface(plugin, CFUUIDGetUUIDBytes(wanted), (LPVOID *)&found);
    IODestroyPlugInInterface(plugin);
    return found;
}

static uint32_t mask(const uint8_t *bytes, uint8_t count) {
    uint32_t all = 0;
    for (uint8_t i = 0; i < count && i < 4; i++) all |= (uint32_t)bytes[i] << (8 * i);
    return all;
}

void mvc_dials_close(Dials *dials) {
    if (!dials) return;
    if (dials->link) (*dials->link)->Release(dials->link);
    free(dials);
}

void *mvc_dials(const char *key) {
    // A USB camera's identity is its place on the bus, its maker and its model, as one hexadecimal number.
    if (strncmp(key, "0x", 2)) return NULL;
    char *end = NULL;
    uint32_t place = (uint32_t)(strtoull(key, &end, 16) >> 32);
    if (!end || *end || !place) return NULL;
    io_iterator_t devices = 0;
    if (IOServiceGetMatchingServices(MACH_PORT_NULL, IOServiceMatching(kIOUSBDeviceClassName), &devices) != kIOReturnSuccess) return NULL;
    IOUSBDeviceInterface **device = NULL;
    for (io_service_t service; !device && (service = IOIteratorNext(devices)); IOObjectRelease(service)) {
        CFTypeRef at = IORegistryEntryCreateCFProperty(service, CFSTR("locationID"), kCFAllocatorDefault, 0);
        int64_t where = 0;
        if (at && CFGetTypeID(at) == CFNumberGetTypeID()) CFNumberGetValue(at, kCFNumberSInt64Type, &where);
        if (at) CFRelease(at);
        if ((uint32_t)where == place) device = plugged(service, kIOUSBDeviceUserClientTypeID, kIOUSBDeviceInterfaceID);
    }
    IOObjectRelease(devices);
    if (!device) return NULL;
    // Class 14 is video, and subclass 1 its controls.
    IOUSBFindInterfaceRequest video = {14, 1, kIOUSBFindInterfaceDontCare, kIOUSBFindInterfaceDontCare};
    io_iterator_t interfaces = 0;
    Dials *dials = calloc(1, sizeof(Dials));
    if (dials && (*device)->CreateInterfaceIterator(device, &video, &interfaces) == kIOReturnSuccess) {
        io_service_t service = IOIteratorNext(interfaces);
        if (service) {
            dials->link = plugged(service, kIOUSBInterfaceUserClientTypeID, kIOUSBInterfaceInterfaceID220);
            IOObjectRelease(service);
        }
        IOObjectRelease(interfaces);
    }
    (*device)->Release(device);
    if (!dials || !dials->link || (*dials->link)->GetInterfaceNumber(dials->link, &dials->number) != kIOReturnSuccess) {
        mvc_dials_close(dials);
        return NULL;
    }
    // 0x24 marks the parts that describe the camera's units.
    IOUSBDescriptorHeader *part = NULL;
    while ((part = (*dials->link)->FindNextAssociatedDescriptor(dials->link, part, 0x24))) {
        const uint8_t *bytes = (const uint8_t *)part;
        uint8_t length = bytes[0];
        if (length > 15 && bytes[2] == 2 && bytes[4] == 0x01 && bytes[5] == 0x02 && length >= 15 + bytes[14]) {
            dials->lens = bytes[3];
            dials->lensHas = mask(bytes + 15, bytes[14]);
        } else if (length > 8 && bytes[2] == 5 && length >= 8 + bytes[7]) {
            dials->colour = bytes[3];
            dials->colourHas = mask(bytes + 8, bytes[7]);
        }
    }
    return dials;
}

// `request` is one of the camera language's own: 0x01 sets, 0x81 reads, 0x82 and 0x83 give the
// limits, and 0x84 the step.
bool mvc_dial(Dials *dials, int knob, int request, int32_t *value) {
    if (knob < 0 || knob >= (int)(sizeof(knobs) / sizeof(knobs[0]))) return false;
    uint8_t unit = knobs[knob].lens ? dials->lens : dials->colour;
    if (!unit || !((knobs[knob].lens ? dials->lensHas : dials->colourHas) >> knobs[knob].bit & 1)) return false;
    uint8_t bytes[4] = {0};
    uint8_t count = knobs[knob].bytes;
    if (request == 0x01) for (int i = 0; i < count; i++) bytes[i] = (uint8_t)((uint32_t)*value >> (8 * i));
    IOUSBDevRequest ask = {
        .bmRequestType = request == 0x01 ? 0x21 : 0xA1, .bRequest = (UInt8)request, .wValue = (UInt16)(knobs[knob].selector << 8),
        .wIndex = (UInt16)(unit << 8 | dials->number), .wLength = count, .pData = bytes,
    };
    IOUSBInterfaceInterface220 **link = dials->link;
    IOReturn result = (*link)->ControlRequest(link, 0, &ask);
    if (result == kIOReturnNotOpen && (*link)->USBInterfaceOpen(link) == kIOReturnSuccess) {
        result = (*link)->ControlRequest(link, 0, &ask);
        (*link)->USBInterfaceClose(link);
    }
    if (result != kIOReturnSuccess) return false;
    if (request != 0x01) *value = count == 2 ? (int32_t)(uint16_t)mask(bytes, 2) : (int32_t)mask(bytes, count);
    return true;
}

void *mvc_open(int kind, const char *key, int64_t screen, int resolution, int fps, bool cursor, bool shield) {
    @autoreleasepool {
        if (kind >= 2) {
            if (@available(macOS 12.3,*)) return (__bridge_retained void *)share(screen,fps,cursor,shield);
            return NULL;
        }
        AVMediaType media = kind ? AVMediaTypeAudio : AVMediaTypeVideo;
        // Without a key it is the default device, opened by someone who just asked for it. They
        // wait for the answer to the permission question instead of having to ask again.
        bool usual = !key[0];
        AVCaptureDevice *device = usual ? [AVCaptureDevice defaultDeviceWithMediaType:media] : [AVCaptureDevice deviceWithUniqueID:[NSString stringWithUTF8String:key]];
        if (!device) return NULL;
        if (usual && [AVCaptureDevice authorizationStatusForMediaType:media] == AVAuthorizationStatusNotDetermined) {
            dispatch_semaphore_t answered = dispatch_semaphore_create(0);
            [AVCaptureDevice requestAccessForMediaType:media completionHandler:^(BOOL allowed){ dispatch_semaphore_signal(answered); }];
            dispatch_semaphore_wait(answered, dispatch_time(DISPATCH_TIME_NOW, 60 * NSEC_PER_SEC));
        }
        if ([AVCaptureDevice authorizationStatusForMediaType:media] == AVAuthorizationStatusNotDetermined) {
            [AVCaptureDevice requestAccessForMediaType:media completionHandler:^(BOOL allowed){}];
            return NULL;
        }
        if ([AVCaptureDevice authorizationStatusForMediaType:media] != AVAuthorizationStatusAuthorized) return NULL;
        AVCaptureDeviceInput *source = [AVCaptureDeviceInput deviceInputWithDevice:device error:nil];
        if (!source) return NULL;
        MVCInput *input = [MVCInput new];
        AVCaptureSession *session = [AVCaptureSession new];
        if (![session canAddInput:source]) return NULL;
        [session addInput:source];
        dispatch_queue_t queue = dispatch_queue_create("mvc.capture",NULL);
        if (kind == 0) {
            AVCaptureSessionPreset preset = resolution >= 2160 ? AVCaptureSessionPreset3840x2160 : resolution >= 1080 ? AVCaptureSessionPreset1920x1080 : AVCaptureSessionPreset1280x720;
            if ([session canSetSessionPreset:preset]) session.sessionPreset = preset;
            AVCaptureVideoDataOutput *video = [AVCaptureVideoDataOutput new];
            video.alwaysDiscardsLateVideoFrames = YES;
            video.videoSettings = @{(id)kCVPixelBufferPixelFormatTypeKey:@(kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange)};
            [video setSampleBufferDelegate:input queue:queue];
            if (![session canAddOutput:video]) return NULL;
            [session addOutput:video];
        } else {
            AVCaptureAudioDataOutput *audio = [AVCaptureAudioDataOutput new];
            audio.audioSettings = @{AVFormatIDKey:@(kAudioFormatLinearPCM), AVSampleRateKey:@48000, AVNumberOfChannelsKey:@2, AVLinearPCMBitDepthKey:@32, AVLinearPCMIsFloatKey:@YES, AVLinearPCMIsNonInterleaved:@NO};
            [audio setSampleBufferDelegate:input queue:queue];
            if (![session canAddOutput:audio]) return NULL;
            [session addOutput:audio];
        }
        input.camera = session;
        BOOL held = kind == 0 && hasten(device, fps);
        [session startRunning];
        if (held) [device unlockForConfiguration];
        return (__bridge_retained void *)input;
    }
}

typedef void (*MVCPictureCallback)(void *, size_t, size_t, const uint8_t *, size_t, const uint8_t *, size_t, int64_t);
typedef void (*MVCSoundCallback)(void *, const float *, const float *, size_t, int64_t);

// No callback outlives this call. Frame planes are only borrowed under the pixel buffer lock.
bool mvc_next(void *handle, void *context, MVCPictureCallback picture, MVCSoundCallback sound) {
    @autoreleasepool {
        MVCInput *input = (__bridge MVCInput *)handle;
        if (input.failed || (input.camera && !input.camera.running)) return false;
        id held;
        @synchronized(input) {
            if (!input.pending.count) return true;
            held = input.pending.firstObject;
            [input.pending removeObjectAtIndex:0];
        }
        CMSampleBufferRef sample = (__bridge CMSampleBufferRef)held;
        CMTime delta = CMTimeSubtract(CMClockGetTime(CMClockGetHostTimeClock()),CMSampleBufferGetPresentationTimeStamp(sample));
        int64_t lag = CMTIME_IS_NUMERIC(delta) ? CMTimeConvertScale(delta,10000000,kCMTimeRoundingMethod_Default).value : 0;
        if (lag < 0 || lag > 5000000) lag = 0;
        CVPixelBufferRef pixels = CMSampleBufferGetImageBuffer(sample);
        if (pixels && picture) {
            if (CVPixelBufferGetPlaneCount(pixels)!=2 || CVPixelBufferLockBaseAddress(pixels,kCVPixelBufferLock_ReadOnly)) return false;
            picture(context,CVPixelBufferGetWidth(pixels),CVPixelBufferGetHeight(pixels),
                CVPixelBufferGetBaseAddressOfPlane(pixels,0),CVPixelBufferGetBytesPerRowOfPlane(pixels,0),
                CVPixelBufferGetBaseAddressOfPlane(pixels,1),CVPixelBufferGetBytesPerRowOfPlane(pixels,1),lag);
            CVPixelBufferUnlockBaseAddress(pixels,kCVPixelBufferLock_ReadOnly);
        } else if (sound) {
            const AudioStreamBasicDescription *fmt = CMAudioFormatDescriptionGetStreamBasicDescription(CMSampleBufferGetFormatDescription(sample));
            if (!fmt || fmt->mFormatID!=kAudioFormatLinearPCM || fmt->mSampleRate!=48000 || fmt->mChannelsPerFrame!=2 ||
                fmt->mBitsPerChannel!=32 || !(fmt->mFormatFlags & kAudioFormatFlagIsFloat)) return false;
            struct { AudioBufferList list; AudioBuffer extra; } buffers = {0};
            CMBlockBufferRef block = NULL;
            if (CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(sample,NULL,&buffers.list,sizeof(buffers),NULL,NULL,kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment,&block)) return false;
            AudioBuffer *a = buffers.list.mBuffers;
            size_t frames = CMSampleBufferGetNumSamples(sample);
            BOOL split = buffers.list.mNumberBuffers == 2;
            if (frames && a[0].mDataByteSize >= frames*(split ? 4 : 8) && (!split || a[1].mDataByteSize >= frames*4))
                sound(context,a[0].mData,split ? a[1].mData : NULL,frames,lag);
            if (block) CFRelease(block);
        }
        return true;
    }
}
void mvc_close(void *handle) {
    @autoreleasepool {
        MVCInput *input = (__bridge_transfer MVCInput *)handle;
        [input.camera stopRunning];
        if (@available(macOS 12.3,*)) {
            [(SCStream *)input.stream stopCaptureWithCompletionHandler:^(NSError *error){}];
            input.stream = nil;
        }
    }
}

// A small bounded queue plays the monitor mix on the selected Core Audio device.
typedef struct {
    AudioQueueRef queue;
    AudioQueueBufferRef slots[3];
    unsigned index;
    _Atomic(bool) busy[3];
} Playback;
static void completed(void *ctx,AudioQueueRef queue,AudioQueueBufferRef buffer) {
    Playback *output = ctx;
    for (int i=0;i<3;i++) if (output->slots[i]==buffer) output->busy[i]=false;
}
void *mvc_output(const char *key) {
    @autoreleasepool {
        Playback *p = calloc(1,sizeof(Playback));
        if (!p) return NULL;
        AudioStreamBasicDescription format = {48000,kAudioFormatLinearPCM,kAudioFormatFlagsNativeFloatPacked,8,1,8,2,32,0};
        if (AudioQueueNewOutput(&format,completed,p,NULL,NULL,0,&p->queue)) {free(p); return NULL;}
        if (key) {
            NSString *device = [NSString stringWithUTF8String:key];
            CFStringRef uid = (__bridge CFStringRef)device;
            if (AudioQueueSetProperty(p->queue,kAudioQueueProperty_CurrentDevice,&uid,sizeof(uid))) goto fail;
        }
        for (int i=0;i<3;i++) if (AudioQueueAllocateBuffer(p->queue,3840,&p->slots[i])) goto fail;
        return p;
    fail:
        AudioQueueDispose(p->queue,true);
        free(p);
        return NULL;
    }
}
int mvc_write(Playback *p,const float *samples) {
    unsigned i = p->index % 3;
    if (p->busy[i]) return 0;
    memcpy(p->slots[i]->mAudioData,samples,3840);
    p->slots[i]->mAudioDataByteSize = 3840;
    p->busy[i] = true;
    if (AudioQueueEnqueueBuffer(p->queue,p->slots[i],0,NULL)) return -1;
    if (++p->index == 2 && AudioQueueStart(p->queue,NULL)) return -1;
    return 1;
}
void mvc_dispose(Playback *p) {
    AudioQueueDispose(p->queue,true);
    free(p);
}
