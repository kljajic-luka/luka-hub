#import "Catch.h"

NSString *_Nullable SottoCatch(void (NS_NOESCAPE ^block)(void)) {
  @try {
    block();
    return nil;
  } @catch (NSException *exception) {
    return exception.name;
  }
}
