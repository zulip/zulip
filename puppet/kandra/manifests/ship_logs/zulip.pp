# @summary Uploads server.log and slow_queries.log, for loading into Loki
#
class kandra::ship_logs::zulip {
  include kandra::ship_logs

  if $kandra::ship_logs::s3_bucket != '' {
    concat::fragment { 'vector_ship_logs_zulip':
      target  => $kandra::vector::conf,
      order   => '50',
      content => template('kandra/vector_ship_logs_zulip.toml.template.erb'),
    }
  }
}
