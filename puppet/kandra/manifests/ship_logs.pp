# @summary Uploads this host's logs to S3, for kandra::loki to load into Loki
#
# The ship_logs_s3_bucket secret turns this on.  The subclasses of
# this class select which logs to upload.
#
class kandra::ship_logs {
  $s3_bucket = zulipsecret('secrets', 'ship_logs_s3_bucket', '')
  if $s3_bucket != '' {
    include kandra::vector
    concat::fragment { 'vector_ship_logs':
      target  => $kandra::vector::conf,
      order   => '50',
      content => template('kandra/vector_ship_logs.toml.template.erb'),
    }
  }
}
