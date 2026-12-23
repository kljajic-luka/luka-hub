#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
/// Runs the block and gives back the name of the Objective-C exception it raised, if any.
/// AVAudioEngine raises one when a device changes in the moment it opens, and Swift cannot catch it.
NSString *_Nullable SottoCatch(void (NS_NOESCAPE ^block)(void));
NS_ASSUME_NONNULL_END
